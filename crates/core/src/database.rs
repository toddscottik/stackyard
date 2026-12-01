//! Database names, secret files, and SQLite backups.
//!
//! MySQL and PostgreSQL processes live in the engine. This module keeps the
//! checks that must not depend on a running server: names, nonempty data
//! directories, and the fact that a password never belongs in a status string.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::{
    backup::{Backup, StepResult},
    Connection, OpenFlags,
};

use crate::create::{file_identity, open_directory, publish};

use crate::error::{Error, Result};

pub const DEFAULT_MYSQL_PORT: u16 = 13306;
pub const DEFAULT_POSTGRES_PORT: u16 = 15432;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DbCreatePlan {
    pub package_id: String,
    pub engine: String,
    pub version: String,
    pub target: String,
    pub port: u16,
    pub data_dir: String,
    pub requires_download: bool,
}

pub fn check_sqlite(path: &Path) -> Result<()> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|err| Error::InvalidMessage(format!("open SQLite file: {err}")))?;
    conn.pragma_query_value(None, "schema_version", |row| row.get::<_, i64>(0))
        .map_err(|err| Error::InvalidMessage(format!("read SQLite schema: {err}")))?;
    Ok(())
}

pub fn require_ident(value: &str, what: &str) -> Result<()> {
    let ok = !value.is_empty()
        && value.len() <= 63
        && value.starts_with(|c: char| c.is_ascii_lowercase())
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    if ok {
        Ok(())
    } else {
        Err(Error::InvalidMessage(format!(
            "{what} {value:?} must be a lowercase identifier"
        )))
    }
}

pub fn require_empty_data_dir(path: &Path) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    let mut entries =
        fs::read_dir(path).map_err(|source| Error::io("read data directory", source))?;
    if entries.next().is_some() {
        return Err(Error::DataDirNotEmpty {
            path: path.to_path_buf(),
        });
    }
    Ok(())
}

pub fn random_secret() -> Result<String> {
    let mut bytes = [0_u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|err| {
        Error::InvalidMessage(format!("could not generate a database password: {err}"))
    })?;
    Ok(hex::encode(bytes))
}

pub fn write_secret(dir: &Path, id: &str, secret: &str) -> Result<PathBuf> {
    fs::create_dir_all(dir).map_err(|source| Error::io("create secrets directory", source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    let path = dir.join(id);
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
        .map_err(|source| Error::io("create secret file", source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    file.write_all(secret.as_bytes())
        .map_err(|source| Error::io("write secret file", source))?;
    Ok(path)
}

pub fn read_secret(path: &Path) -> Result<String> {
    let text = fs::read_to_string(path).map_err(|source| Error::io("read secret file", source))?;
    Ok(text.trim().to_string())
}

pub fn redact(text: &str, secret: &str) -> String {
    if secret.is_empty() {
        return text.to_string();
    }
    text.replace(secret, "[redacted]")
}

pub fn sqlite_init(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|source| Error::io("create sqlite directory", source))?;
    }
    let conn = Connection::open(path)
        .map_err(|err| Error::InvalidMessage(format!("open sqlite: {err}")))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS stackyard_probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);",
    )
    .map_err(|err| Error::InvalidMessage(format!("initialize sqlite: {err}")))?;
    Ok(())
}

pub fn sqlite_write(path: &Path, id: i64, note: &str) -> Result<()> {
    let conn = Connection::open(path)
        .map_err(|err| Error::InvalidMessage(format!("open sqlite: {err}")))?;
    conn.execute(
        "INSERT INTO stackyard_probe (id, note) VALUES (?1, ?2)",
        rusqlite::params![id, note],
    )
    .map_err(|err| Error::InvalidMessage(format!("write sqlite: {err}")))?;
    Ok(())
}

pub fn sqlite_read(path: &Path, id: i64) -> Result<Option<String>> {
    let conn = Connection::open(path)
        .map_err(|err| Error::InvalidMessage(format!("open sqlite: {err}")))?;
    let mut stmt = conn
        .prepare("SELECT note FROM stackyard_probe WHERE id = ?1")
        .map_err(|err| Error::InvalidMessage(format!("read sqlite: {err}")))?;
    let mut rows = stmt
        .query(rusqlite::params![id])
        .map_err(|err| Error::InvalidMessage(format!("read sqlite: {err}")))?;
    match rows
        .next()
        .map_err(|err| Error::InvalidMessage(format!("read sqlite: {err}")))?
    {
        Some(row) => {
            Ok(Some(row.get(0).map_err(|err| {
                Error::InvalidMessage(format!("read sqlite: {err}"))
            })?))
        }
        None => Ok(None),
    }
}

pub fn sqlite_backup(source: &Path, destination: &Path) -> Result<()> {
    sqlite_copy(source, destination, &AtomicBool::new(false))
}

pub fn sqlite_copy(source: &Path, destination: &Path, cancel: &AtomicBool) -> Result<()> {
    let src = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|err| Error::InvalidMessage(format!("open SQLite source: {err}")))?;
    write_backup_file(destination, cancel, |stage, _| {
        let mut dst = Connection::open_with_flags(stage, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|err| Error::InvalidMessage(format!("open SQLite destination: {err}")))?;
        let started = Instant::now();
        let backup = Backup::new(&src, &mut dst)
            .map_err(|err| Error::InvalidMessage(format!("SQLite backup: {err}")))?;
        loop {
            check_backup_cancelled(cancel)?;
            if started.elapsed() >= Duration::from_secs(120) {
                return Err(Error::OperationFailed(
                    "SQLite copy timed out. Retry when the database is less busy.".into(),
                ));
            }
            match backup
                .step(128)
                .map_err(|err| Error::InvalidMessage(format!("SQLite backup: {err}")))?
            {
                StepResult::Done => break,
                StepResult::Busy | StepResult::Locked => {
                    std::thread::sleep(Duration::from_millis(50))
                }
                _ => {}
            }
        }
        drop(backup);
        let valid = dst.pragma_query_value(None, "quick_check", |row| row.get::<_, String>(0));
        if !matches!(valid.as_deref(), Ok("ok")) {
            return Err(Error::InvalidMessage(
                "The SQLite copy failed its integrity check.".into(),
            ));
        }
        Ok(())
    })
}

pub fn check_backup_cancelled(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled {
            id: "database transfer".into(),
        });
    }
    Ok(())
}

pub fn write_backup_file(
    destination: &Path,
    cancel: &AtomicBool,
    write: impl FnOnce(&Path, &File) -> Result<()>,
) -> Result<()> {
    let name = destination
        .file_name()
        .ok_or_else(|| Error::InvalidMessage("Choose a new backup file.".into()))?;
    let parent = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let directory = parent
        .canonicalize()
        .map_err(|source| Error::io("open backup directory", source))?;
    let target = directory.join(name);
    let exists =
        || Error::InvalidMessage("The destination already exists. Choose a new file.".into());
    match target.symlink_metadata() {
        Ok(_) => return Err(exists()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(source) => return Err(Error::io("inspect backup destination", source)),
    }
    let parent = open_directory(&directory)?;
    check_backup_cancelled(cancel)?;
    let stage = directory.join(format!(".stackyard-backup-{}", random_secret()?));
    let mut options = OpenOptions::new();
    options.read(true).write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options
        .open(&stage)
        .map_err(|source| Error::io("stage database backup", source))?;
    let written = write(&stage, &file).and_then(|()| {
        file.sync_all()
            .map_err(|source| Error::io("sync database backup", source))
    });
    drop(file);
    let result = written.and_then(|()| {
        check_backup_cancelled(cancel)?;
        if file_identity(&parent)? != file_identity(&open_directory(&directory)?)? {
            return Err(Error::InvalidMessage(
                "The backup directory changed. Choose the destination again.".into(),
            ));
        }
        publish(&parent, &stage, &target).map_err(|source| {
            if source.kind() == std::io::ErrorKind::AlreadyExists {
                exists()
            } else {
                Error::io("publish database backup", source)
            }
        })
    });
    if result.is_err() {
        let _ = fs::remove_file(&stage);
    }
    result
}

pub fn contained_sqlite(project_root: &Path, requested: &Path) -> Result<PathBuf> {
    if requested
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(Error::InvalidMessage(
            "sqlite path must stay inside the project".to_string(),
        ));
    }
    let joined = if requested.is_absolute() {
        requested.to_path_buf()
    } else {
        project_root.join(requested)
    };
    let root = project_root
        .canonicalize()
        .map_err(|err| Error::io("resolve SQLite project root", err))?;
    for ancestor in joined.ancestors() {
        match ancestor.symlink_metadata() {
            Ok(_) => {
                let canonical = ancestor
                    .canonicalize()
                    .map_err(|err| Error::io("resolve SQLite path", err))?;
                if canonical.starts_with(&root) && joined != project_root && joined != root {
                    return Ok(joined);
                }
                break;
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(Error::io("inspect SQLite path", err)),
        }
    }
    Err(Error::InvalidMessage(
        "SQLite file must stay inside the project".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nonempty_directory_is_refused_and_kept() {
        let dir = crate::paths::disposable_dir("db-empty");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("marker.txt"), "keep").unwrap();
        let err = require_empty_data_dir(&dir).unwrap_err();
        assert!(matches!(err, Error::DataDirNotEmpty { .. }));
        assert_eq!(fs::read_to_string(dir.join("marker.txt")).unwrap(), "keep");
    }

    #[test]
    fn sqlite_round_trip_survives_a_backup() {
        let dir = crate::paths::disposable_dir("sqlite");
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("app.sqlite");
        let copy = dir.join("app-copy.sqlite");
        sqlite_init(&db).unwrap();
        sqlite_write(&db, 1, "kept").unwrap();
        sqlite_backup(&db, &copy).unwrap();
        assert_eq!(sqlite_read(&copy, 1).unwrap().as_deref(), Some("kept"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn sqlite_copy_includes_committed_wal_data_and_keeps_existing_outputs() {
        let dir = crate::paths::disposable_dir("sqlite-wal-copy");
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("live.sqlite");
        let output = dir.join("backup.sqlite");
        let restored = dir.join("restored.sqlite");
        let writer = Connection::open(&source).unwrap();
        writer.execute_batch("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE ledger (note TEXT); INSERT INTO ledger VALUES ('captured');").unwrap();
        assert!(dir.join("live.sqlite-wal").metadata().unwrap().len() > 0);
        sqlite_backup(&source, &output).unwrap();
        writer
            .execute("UPDATE ledger SET note = 'current'", [])
            .unwrap();
        sqlite_backup(&output, &restored).unwrap();
        let read = |path: &Path| {
            Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap()
                .query_row("SELECT note FROM ledger", [], |row| row.get::<_, String>(0))
                .unwrap()
        };
        assert_eq!(read(&restored), "captured");
        assert_eq!(read(&source), "current");
        assert!(sqlite_backup(&source, &output)
            .unwrap_err()
            .to_string()
            .contains("already exists"));
        assert_eq!(read(&output), "captured");
        let cancelled = dir.join("cancelled.sqlite");
        assert!(matches!(
            sqlite_copy(&source, &cancelled, &AtomicBool::new(true)),
            Err(Error::Cancelled { .. })
        ));
        assert!(!cancelled.exists());
        let invalid = dir.join("invalid.sqlite");
        fs::write(&invalid, b"not a SQLite database").unwrap();
        assert!(sqlite_backup(&invalid, &cancelled).is_err());
        assert!(!cancelled.exists());
        assert!(sqlite_backup(&dir.join("missing.sqlite"), &cancelled).is_err());
        assert!(!dir.join("missing.sqlite").exists());
        assert!(fs::read_dir(&dir).unwrap().all(|entry| {
            !entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".stackyard-backup-")
        }));
        drop(writer);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn status_text_does_not_keep_a_password() {
        let secret = "abc123secret";
        let shown = redact(&format!("failed for password {secret}"), secret);
        assert!(!shown.contains(secret));
        assert!(shown.contains("[redacted]"));
    }

    #[test]
    fn names_reject_sql_punctuation() {
        assert!(require_ident("yard", "database").is_ok());
        assert!(require_ident("yard-1", "database").is_err());
        assert!(require_ident("Yard", "database").is_err());
        assert!(require_ident("yard;drop", "database").is_err());
    }
}
