//! Reviewed, append-only export of database mappings to a service's .env file.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::create::{file_identity, file_link_count, is_redirect, open_directory, publish};
use crate::database_env::resolve_mappings;
use crate::{contained_dir, load_project_manifest, random_secret, Error, Result, Store};

const MAX_ENV_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DotenvPreview {
    pub review_id: String,
    pub path: String,
    pub additions: Vec<String>,
    pub kept: Vec<String>,
    pub contains_credentials: bool,
}

#[derive(Default)]
pub struct DotenvReviews {
    active: Mutex<HashMap<(String, String), Review>>,
}

struct Review {
    id: String,
    path: PathBuf,
    fingerprint: [u8; 32],
    writes: bool,
}

struct Prepared {
    path: PathBuf,
    parent: File,
    file: Option<File>,
    contents: Vec<u8>,
    suffix: String,
    additions: Vec<String>,
    kept: Vec<String>,
    contains_credentials: bool,
}

impl DotenvReviews {
    pub fn preview(&self, data: &Path, project: &str, service: &str) -> Result<DotenvPreview> {
        let prepared = prepare(data, project, service, false)?;
        let id = random_secret()
            .map_err(|_| Error::InvalidMessage("Could not start a .env review.".into()))?;
        let review = Review {
            id: id.clone(),
            fingerprint: prepared.fingerprint()?,
            path: prepared.path.clone(),
            writes: !prepared.additions.is_empty(),
        };
        self.active
            .lock()
            .map_err(|_| review_error())?
            .insert((project.into(), service.into()), review);
        Ok(DotenvPreview {
            review_id: id,
            path: prepared.path.display().to_string(),
            additions: prepared.additions,
            kept: prepared.kept,
            contains_credentials: prepared.contains_credentials,
        })
    }

    pub fn apply(&self, data: &Path, project: &str, service: &str, id: &str) -> Result<usize> {
        let key = (project.into(), service.into());
        let mut active = self.active.lock().map_err(|_| review_error())?;
        let review = active
            .get(&key)
            .filter(|review| review.id == id)
            .ok_or_else(review_error)?;
        let mut prepared = prepare(data, project, service, review.writes)?;
        if prepared.path != review.path || prepared.fingerprint()? != review.fingerprint {
            return Err(review_error());
        }
        active.remove(&key);
        if !prepared.additions.is_empty() {
            prepared.write(id)?;
        }
        Ok(prepared.additions.len())
    }
}

impl Prepared {
    fn fingerprint(&self) -> Result<[u8; 32]> {
        let mut hash = Sha256::new();
        hash.update(file_identity(&self.parent)?);
        if let Some(file) = &self.file {
            hash.update(file_identity(file)?);
        }
        hash.update([u8::from(self.file.is_some())]);
        hash.update(Sha256::digest(&self.contents));
        hash.update(Sha256::digest(self.suffix.as_bytes()));
        for variable in &self.kept {
            hash.update(variable);
            hash.update([0]);
        }
        Ok(hash.finalize().into())
    }

    fn write(&mut self, id: &str) -> Result<()> {
        let parent_path = self.path.parent().ok_or_else(review_error)?;
        if file_identity(&open_directory(parent_path)?)? != file_identity(&self.parent)? {
            return Err(review_error());
        }
        if let Some(file) = &mut self.file {
            // Keep the append on the reviewed handle. Recheck that the name still resolves to it.
            let current = open_dotenv(&self.path, false)?.ok_or_else(review_error)?;
            if file_identity(file)? != file_identity(&current)? {
                return Err(review_error());
            }
            file.write_all(self.suffix.as_bytes())
                .and_then(|()| file.sync_data())
                .map_err(|source| Error::io("append database mappings to .env", source))
        } else {
            let stage = parent_path.join(format!(".env.stackyard-{id}"));
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options
                .open(&stage)
                .map_err(|source| Error::io("stage .env", source))?;
            let result = file
                .write_all(self.suffix.as_bytes())
                .and_then(|()| file.sync_all());
            drop(file);
            let result = result.and_then(|()| publish(&self.parent, &stage, &self.path));
            if result.is_err() {
                let _ = fs::remove_file(&stage);
            }
            result.map_err(|source| {
                if source.kind() == io::ErrorKind::AlreadyExists {
                    review_error()
                } else {
                    Error::io("create .env", source)
                }
            })
        }
    }
}

fn review_error() -> Error {
    Error::InvalidMessage("The .env review is no longer current. Preview the export again.".into())
}

fn prepare(data: &Path, project_id: &str, service_id: &str, apply: bool) -> Result<Prepared> {
    let (project, manifest) = load_project_manifest(data, project_id)?;
    let service = manifest
        .service(service_id)
        .ok_or_else(|| Error::InvalidMessage("The selected service is missing.".into()))?;
    let directory = contained_dir(Path::new(&project.root), &service.working_directory)?;
    let parent = open_directory(&directory)?;
    let path = directory.join(".env");
    let mut file = open_dotenv(&path, apply)?;
    let mut contents = Vec::new();
    if let Some(file) = &mut file {
        if apply {
            file.try_lock().map_err(|_| {
                Error::InvalidMessage(
                    "Could not lock .env. Close other writers and try again.".into(),
                )
            })?;
        }
        file.take(MAX_ENV_BYTES as u64 + 1)
            .read_to_end(&mut contents)
            .map_err(|source| Error::io("read .env", source))?;
    }
    if contents.len() > MAX_ENV_BYTES {
        return Err(Error::InvalidMessage(
            "The existing .env exceeds 1 MiB.".into(),
        ));
    }
    let text = std::str::from_utf8(&contents)
        .map_err(|_| Error::InvalidMessage("The existing .env must be UTF-8.".into()))?
        .trim_start_matches('\u{feff}');
    let existing = existing_names(text)?;
    let store = Store::open(data)?;
    let (kept, additions): (Vec<_>, Vec<_>) = store
        .db_mappings(&project.id, Some(service_id))?
        .into_iter()
        .partition(|mapping| existing.contains(&mapping.variable));
    let resolved = resolve_mappings(&store, &project, service, additions, false)?;
    let newline = match text.split_once('\n') {
        Some((first, _)) if first.ends_with('\r') => "\r\n",
        _ => "\n",
    };
    let mut suffix = String::new();
    if !resolved.entries.is_empty() && !text.is_empty() && !text.ends_with('\n') {
        suffix.push_str(newline);
    }
    let mut additions = Vec::new();
    for (variable, value) in resolved.entries {
        encode_entry(&mut suffix, &variable, &value, newline)?;
        additions.push(variable);
    }
    if contents.len() + suffix.len() > MAX_ENV_BYTES {
        return Err(Error::InvalidMessage(
            "The resulting .env would exceed 1 MiB.".into(),
        ));
    }
    Ok(Prepared {
        path,
        parent,
        file,
        contents,
        suffix,
        additions,
        kept: kept.into_iter().map(|mapping| mapping.variable).collect(),
        contains_credentials: resolved.has_credentials,
    })
}

fn open_dotenv(path: &Path, append: bool) -> Result<Option<File>> {
    let ordinary = |metadata: &fs::Metadata| metadata.is_file() && !is_redirect(metadata);
    let unsafe_target =
        || Error::InvalidMessage("The .env must be an ordinary, unlinked file.".into());
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(Error::io("inspect .env", error)),
        Ok(metadata) if !ordinary(&metadata) => return Err(unsafe_target()),
        Ok(_) => {}
    }
    let mut options = OpenOptions::new();
    options.read(true).append(append);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x00200000;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options
        .open(path)
        .map_err(|source| Error::io("open .env", source))?;
    let metadata = file
        .metadata()
        .map_err(|source| Error::io("inspect .env", source))?;
    if !ordinary(&metadata) || file_link_count(&file)? != 1 {
        return Err(unsafe_target());
    }
    Ok(Some(file))
}

fn existing_names(text: &str) -> Result<HashSet<String>> {
    let mut names = HashSet::new();
    let mut quote = None;
    for line in text.lines() {
        if let Some(delimiter) = quote {
            if closes_quote(line, delimiter) {
                quote = None;
            }
            continue;
        }
        let Some((key, value)) = assignment(line) else {
            continue;
        };
        names.insert(key.to_ascii_uppercase());
        if let Some(delimiter @ ('\'' | '"' | '`')) = value.chars().next() {
            if !closes_quote(&value[delimiter.len_utf8()..], delimiter) {
                quote = Some(delimiter);
            }
        }
    }
    if quote.is_some() {
        return Err(Error::InvalidMessage(
            "The existing .env has an unterminated quoted value.".into(),
        ));
    }
    Ok(names)
}

fn assignment(line: &str) -> Option<(&str, &str)> {
    let mut line = line.trim_start();
    if let Some(rest) = line
        .strip_prefix("export")
        .filter(|rest| rest.starts_with(char::is_whitespace))
    {
        line = rest.trim_start();
    }
    let (key, rest) = if let Some(quoted) = line.strip_prefix('\'') {
        quoted.split_once('\'')?
    } else {
        let end = line
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')))
            .unwrap_or(line.len());
        line.split_at(end)
    };
    if key.is_empty() {
        return None;
    }
    let rest = rest.trim_start();
    let value = rest.strip_prefix('=').or_else(|| {
        rest.strip_prefix(':')
            .filter(|tail| tail.starts_with(char::is_whitespace))
    })?;
    Some((key, value.trim_start()))
}

fn closes_quote(value: &str, delimiter: char) -> bool {
    let mut escaped = false;
    for c in value.chars() {
        if c == delimiter && !escaped {
            return true;
        }
        escaped = c == '\\' && !escaped;
    }
    false
}

fn encode_entry(output: &mut String, variable: &str, value: &str, newline: &str) -> Result<()> {
    // Use forms that round-trip across common dotenv loaders without expansion or escape decoding.
    let delimiter = if value.chars().all(|c| !c.is_control() && c != '$') {
        if !value.contains('\'') && !value.contains("\\\\") && !value.ends_with('\\') {
            Some('\'')
        } else if !value.contains(['"', '\\']) {
            Some('"')
        } else {
            None
        }
    } else {
        None
    };
    let delimiter = delimiter.ok_or_else(|| Error::InvalidMessage(format!(
        "{variable} contains characters that cannot be exported safely as a literal .env value. For database credentials, try mapping the Connection URL."
    )))?;
    output.push_str(variable);
    output.push('=');
    output.push(delimiter);
    output.push_str(value);
    output.push(delimiter);
    output.push_str(newline);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_assignments_without_reading_keys_from_comments_or_multiline_values() {
        let input = "# DATABASE_URL=comment\r\n  export app_host = localhost\r\n'plain_key'=keep\r\nport: 1234\r\nOTHER = \"escaped \\\" quote\r\nFAKE_KEY=value\r\nend\"\r\nEMPTY=\r\nLAST=1";
        assert_eq!(
            existing_names(input).unwrap(),
            HashSet::from([
                "APP_HOST".into(),
                "PLAIN_KEY".into(),
                "PORT".into(),
                "OTHER".into(),
                "EMPTY".into(),
                "LAST".into(),
            ])
        );
        let error = existing_names("OTHER='this is private\nAPP_HOST=not an assignment")
            .unwrap_err()
            .to_string();
        assert!(error.contains("unterminated"));
        assert!(!error.contains("this is private"));
    }

    #[test]
    fn quotes_whitespace_hashes_apostrophes_and_normal_windows_paths() {
        let mut output = String::new();
        encode_entry(&mut output, "FIRST", " a#b ", "\r\n").unwrap();
        encode_entry(&mut output, "SECOND", "a'b", "\r\n").unwrap();
        encode_entry(&mut output, "THIRD", r"C:\Users\Name\data file.db", "\r\n").unwrap();
        assert_eq!(
            output,
            "FIRST=' a#b '\r\nSECOND=\"a'b\"\r\nTHIRD='C:\\Users\\Name\\data file.db'\r\n"
        );
        for unsupported in ["private$secret", "private\nsecret", "private'\"secret"] {
            let error = encode_entry(&mut output, "APP_PASSWORD", unsupported, "\n")
                .unwrap_err()
                .to_string();
            assert!(error.contains("APP_PASSWORD"));
            assert!(!error.contains("private"));
        }
    }
}
