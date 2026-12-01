//! Reviewable local Web settings. System files and native trust stores are edited
//! by the user through the OS. File operations here target ordinary named files.

use std::collections::{BTreeSet, HashMap};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::create::{file_identity, file_link_count, is_redirect, open_directory, publish};
use crate::{
    fingerprint, plain_path, random_secret, validate_host, Error, Result, HOSTS_MARK, TRUST_FILE,
};

const MAX_FILE: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Ports {
        http_port: u16,
        https_port: u16,
    },
    Hosts {
        path: Option<String>,
        remove: bool,
    },
    Certificate {
        directory: Option<String>,
        remove: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Detail {
    Ports {
        current_http_port: u16,
        current_https_port: u16,
        http_port: u16,
        https_port: u16,
        site_count: usize,
        reload: bool,
    },
    Hosts {
        path: String,
        system: bool,
        added: Vec<String>,
        removed: Vec<String>,
        conflicts: Vec<String>,
    },
    Certificate {
        ca_path: String,
        sha256: String,
        thumbprint: String,
        directory: Option<String>,
        changed_files: Vec<String>,
        remove: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Review {
    pub revision: String,
    pub detail: Detail,
}

impl Review {
    pub fn new(detail: Detail, snapshot: impl Serialize) -> Result<Self> {
        let encoded = serde_json::to_vec(&detail).map_err(invalid)?;
        if encoded.len() > crate::protocol::MAX_MESSAGE_BYTES / 2 {
            return Err(invalid(
                "The review is too large. Review fewer published sites at once.",
            ));
        }
        let mut digest = Sha256::new();
        digest.update(encoded);
        digest.update(serde_json::to_vec(&snapshot).map_err(invalid)?);
        Ok(Self {
            revision: hex::encode(digest.finalize()),
            detail,
        })
    }

    pub fn require(&self, revision: &str) -> Result<()> {
        if self.revision == revision {
            Ok(())
        } else {
            Err(stale())
        }
    }
}

pub struct HostsPlan {
    pub review: Review,
    directory: Directory,
    target: PathBuf,
    existing: Option<Snapshot>,
    next: String,
    system: bool,
}

impl HostsPlan {
    pub fn preview(path: Option<&Path>, desired: &[String]) -> Result<Self> {
        let system_path = system_hosts()?;
        let requested = path.unwrap_or(&system_path);
        let name = requested
            .file_name()
            .ok_or_else(|| invalid("Choose a hosts file."))?;
        let parent = requested
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let directory = Directory::open(parent)?;
        let target = directory.path.join(name);
        let system = requested == system_path
            || paths_match(&target, &system_path)
            || system_path.canonicalize().is_ok_and(|path| {
                paths_match(&target, &path)
                    || target
                        .canonicalize()
                        .is_ok_and(|target| paths_match(&target, &path))
            });
        let existing = Snapshot::read(&target)?;
        let original = existing.as_ref().map_or("", |file| file.text.as_str());
        let (next, added, removed, conflicts) = update_hosts(original, desired);
        if next.len() > MAX_FILE {
            return Err(invalid(
                "The updated hosts file would exceed the 256 KiB review limit.",
            ));
        }
        let detail = Detail::Hosts {
            path: display(&target),
            system,
            added,
            removed,
            conflicts,
        };
        let review = Review::new(detail, (&directory.identity, existing.as_ref(), &next))?;
        Ok(Self {
            review,
            directory,
            target,
            existing,
            next,
            system,
        })
    }

    pub fn apply(self) -> Result<()> {
        if self.system {
            return Err(invalid(
                "Apply the reviewed lines in the operating system's hosts file editor.",
            ));
        }
        if self.existing.as_ref().map_or("", |file| file.text.as_str()) == self.next {
            return Ok(());
        }
        if let Some(file) = self.existing.as_ref() {
            // A writable directory must not bypass permissions on the reviewed file.
            let opened = open_file(&self.target, true)?;
            if file.identity != file_identity(&opened)? {
                return Err(stale());
            }
            let mode = opened
                .metadata()
                .map_err(|source| Error::io("read hosts permissions", source))?;
            drop(opened);
            self.directory
                .write(&self.target, &self.next, Some(mode), self.existing.as_ref())
        } else {
            self.directory.write(&self.target, &self.next, None, None)
        }
    }
}

fn update_hosts(
    original: &str,
    desired: &[String],
) -> (String, Vec<String>, Vec<String>, Vec<String>) {
    let (bom, body) = original
        .strip_prefix('\u{feff}')
        .map_or(("", original), |rest| ("\u{feff}", rest));
    let eol = if body
        .split_inclusive('\n')
        .next()
        .is_some_and(|line| line.ends_with("\r\n"))
    {
        "\r\n"
    } else {
        "\n"
    };
    let mut aliases = HashMap::new();
    for line in body.lines().filter(|line| managed_host(line).is_none()) {
        let mut words = line.split('#').next().unwrap_or("").split_whitespace();
        if let Some(ip) = words.next().and_then(|ip| ip.parse::<IpAddr>().ok()) {
            for alias in words {
                let alias = alias.trim_end_matches('.').to_ascii_lowercase();
                // Any non-loopback entry for a name is a conflict.
                *aliases.entry(alias).or_insert(true) &= ip.is_loopback();
            }
        }
    }
    let mut needed = BTreeSet::new();
    let mut conflicts = BTreeSet::new();
    for host in desired {
        match aliases.get(host) {
            None => {
                needed.insert(host.as_str());
            }
            Some(false) => {
                conflicts.insert(host.clone());
            }
            Some(true) => {}
        }
    }

    let mut kept = String::new();
    let mut removed = Vec::new();
    for line in body.split_inclusive('\n') {
        let text = line.trim_end_matches(['\r', '\n']);
        if managed_host(text).is_some_and(|host| !needed.remove(host)) {
            removed.push(text.to_string());
        } else {
            kept.push_str(line);
        }
    }
    let added: Vec<_> = needed
        .into_iter()
        .map(|host| format!("127.0.0.1 {host} {HOSTS_MARK}"))
        .collect();
    // Prepend complete managed lines so removal can restore a file with no
    // trailing newline byte for byte.
    let mut next = bom.to_string();
    for line in &added {
        next.push_str(line);
        next.push_str(eol);
    }
    next.push_str(&kept);
    (next, added, removed, conflicts.into_iter().collect())
}

fn managed_host(line: &str) -> Option<&str> {
    let host = line
        .strip_prefix("127.0.0.1 ")?
        .strip_suffix(" # stackyard")?;
    (validate_host(host, true).ok()?.as_str() == host).then_some(host)
}

pub struct CertificatePlan {
    pub review: Review,
    files: Option<CertificateFiles>,
    pem: String,
    remove: bool,
}

struct CertificateFiles {
    directory: Directory,
    cert: PathBuf,
    marker: PathBuf,
    cert_before: Option<Snapshot>,
    marker_before: Option<Snapshot>,
    marker_text: String,
}

impl CertificatePlan {
    pub fn preview(ca_path: &Path, directory: Option<&Path>, remove: bool) -> Result<Self> {
        let pem = Snapshot::read(ca_path)?
            .ok_or_else(|| invalid("Publish a site to create the local certificate first."))?
            .text;
        let payload = pem
            .trim()
            .strip_prefix("-----BEGIN CERTIFICATE-----")
            .and_then(|text| text.strip_suffix("-----END CERTIFICATE-----"));
        if !payload.is_some_and(|text| !text.contains('-')) {
            return Err(invalid(
                "The local CA file must contain one public certificate.",
            ));
        }
        let certificate =
            pem::parse(&pem).map_err(|error| invalid(format!("Read the local CA: {error}")))?;
        let der = certificate.contents();
        let mut changed_files = Vec::new();
        let files = directory.map(|path| -> Result<_> {
            let directory = Directory::open(path)?;
            let cert = directory.path.join(TRUST_FILE);
            let marker = directory.path.join(format!("{TRUST_FILE}.fingerprint"));
            let cert_before = Snapshot::read(&cert)?;
            let marker_before = Snapshot::read(&marker)?;
            let marker_text = fingerprint(&pem);
            let owned = marker_before.as_ref().is_some_and(|value| value.text.trim() == marker_text);
            if marker_before.is_some() && !owned
                || cert_before.as_ref().is_some_and(|value| !owned || value.text != pem)
            {
                return Err(invalid("This folder contains a certificate or marker that Stackyard cannot verify. Choose another folder."));
            }
            for (path, exists) in [(&cert, cert_before.is_some()), (&marker, marker_before.is_some())] {
                if exists == remove {
                    changed_files.push(display(path));
                }
            }
            Ok(CertificateFiles { directory, cert, marker, cert_before, marker_before, marker_text })
        }).transpose()?;
        let detail = Detail::Certificate {
            ca_path: display(ca_path),
            sha256: hex::encode_upper(Sha256::digest(der)),
            thumbprint: hex::encode_upper(sha1::Sha1::digest(der)),
            directory: files.as_ref().map(|files| display(&files.directory.path)),
            changed_files,
            remove,
        };
        let review = Review::new(
            detail,
            (
                &pem,
                files.as_ref().map(|files| {
                    (
                        &files.directory.identity,
                        &files.cert_before,
                        &files.marker_before,
                    )
                }),
            ),
        )?;
        Ok(Self {
            review,
            files,
            pem,
            remove,
        })
    }

    pub fn apply(self) -> Result<()> {
        let files = self.files.ok_or_else(|| {
            invalid("Use the operating system's certificate manager to change trust.")
        })?;
        files
            .directory
            .check(&files.cert, files.cert_before.as_ref())?;
        files
            .directory
            .check(&files.marker, files.marker_before.as_ref())?;
        if self.remove {
            if files.cert_before.is_some() {
                remove_file(&files.cert)?;
            }
            if files.marker_before.is_some() {
                files
                    .directory
                    .check(&files.marker, files.marker_before.as_ref())?;
                remove_file(&files.marker)?;
            }
        } else {
            // A matching marker without the copy is recoverable after an
            // interrupted operation. Publish both with exclusive destinations.
            if files.marker_before.is_none() {
                files
                    .directory
                    .write(&files.marker, &files.marker_text, None, None)?;
            }
            if files.cert_before.is_none() {
                files.directory.write(&files.cert, &self.pem, None, None)?;
            }
        }
        Ok(())
    }
}

struct Directory {
    path: PathBuf,
    anchor: File,
    identity: String,
}

impl Directory {
    fn open(path: &Path) -> Result<Self> {
        let path = path
            .canonicalize()
            .map_err(|source| Error::io("open Web settings folder", source))?;
        let anchor = open_directory(&path)?;
        let identity = file_identity(&anchor)?;
        Ok(Self {
            path,
            anchor,
            identity,
        })
    }

    fn check(&self, path: &Path, expected: Option<&Snapshot>) -> Result<()> {
        if file_identity(&open_directory(&self.path)?)? != self.identity
            || Snapshot::read(path)?.as_ref() != expected
        {
            return Err(stale());
        }
        Ok(())
    }

    fn write(
        &self,
        target: &Path,
        text: &str,
        mode: Option<Metadata>,
        expected: Option<&Snapshot>,
    ) -> Result<()> {
        let stage = self
            .path
            .join(format!(".stackyard-web-{}", random_secret()?));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&stage)
            .map_err(|source| Error::io("stage Web settings file", source))?;
        let result = (|| {
            file.write_all(text.as_bytes())
                .map_err(|source| Error::io("write staged Web settings file", source))?;
            if let Some(mode) = mode {
                file.set_permissions(mode.permissions())
                    .map_err(|source| Error::io("preserve hosts permissions", source))?;
            }
            file.sync_all()
                .map_err(|source| Error::io("sync staged Web settings file", source))?;
            drop(file);
            self.check(target, expected)?;
            if expected.is_some() {
                fs::rename(&stage, target)
            } else {
                publish(&self.anchor, &stage, target)
            }
            .map_err(|source| Error::io("publish Web settings file", source))
        })();
        if result.is_err() {
            let _ = fs::remove_file(stage);
        }
        result
    }
}

#[derive(PartialEq, Eq, Serialize)]
struct Snapshot {
    identity: String,
    text: String,
}

impl Snapshot {
    fn read(path: &Path) -> Result<Option<Self>> {
        match path.symlink_metadata() {
            Ok(meta) if meta.is_file() && !is_redirect(&meta) => {}
            Ok(_) => {
                return Err(invalid(
                    "Choose an ordinary file without symbolic links or junctions.",
                ))
            }
            Err(source) if source.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(source) => return Err(Error::io("inspect Web settings file", source)),
        }
        let file = open_file(path, false)?;
        let identity = file_identity(&file)?;
        let mut text = Vec::new();
        file.take((MAX_FILE + 1) as u64)
            .read_to_end(&mut text)
            .map_err(|source| Error::io("read Web settings file", source))?;
        if text.len() > MAX_FILE || text.contains(&0) {
            return Err(invalid("Choose a UTF-8 text file smaller than 256 KiB."));
        }
        let text = String::from_utf8(text).map_err(|_| invalid("Choose a UTF-8 text file."))?;
        Ok(Some(Self { identity, text }))
    }
}

fn open_file(path: &Path, write: bool) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(write);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options
        .open(path)
        .map_err(|source| Error::io("open Web settings file", source))?;
    let meta = file
        .metadata()
        .map_err(|source| Error::io("inspect open Web settings file", source))?;
    if !meta.is_file() || is_redirect(&meta) || file_link_count(&file)? != 1 {
        return Err(invalid(
            "Choose an ordinary file without symbolic or hard links.",
        ));
    }
    Ok(file)
}

#[cfg(windows)]
fn system_hosts() -> Result<PathBuf> {
    // Ask the OS for the shared Windows directory instead of trusting the caller's environment.
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemWindowsDirectoryW(buffer: *mut u16, size: u32) -> u32;
    }
    use std::os::windows::ffi::OsStringExt;
    let mut path = [0u16; 260];
    // The buffer is writable and the length passed to Windows is its capacity.
    let length =
        unsafe { GetSystemWindowsDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
    if length == 0 || length >= path.len() {
        return Err(invalid(
            "Windows did not return the location of the system hosts file.",
        ));
    }
    let root = PathBuf::from(std::ffi::OsString::from_wide(&path[..length]));
    Ok(root.join(r"System32\drivers\etc\hosts"))
}

#[cfg(not(windows))]
fn system_hosts() -> Result<PathBuf> {
    Ok(PathBuf::from("/etc/hosts"))
}

fn paths_match(left: &Path, right: &Path) -> bool {
    left == right || (cfg!(windows) && display(left).eq_ignore_ascii_case(&display(right)))
}

fn display(path: &Path) -> String {
    plain_path(path.to_path_buf()).display().to_string()
}

fn remove_file(path: &Path) -> Result<()> {
    fs::remove_file(path).map_err(|source| Error::io("remove verified certificate file", source))
}

fn invalid(message: impl ToString) -> Error {
    Error::InvalidMessage(message.to_string())
}

fn stale() -> Error {
    invalid("The Web settings changed since this preview. Review the change again.")
}
