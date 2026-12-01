//! Machine-local service mappings and explicit database credential access.

use std::collections::HashMap;
use std::fmt::{self, Write};
use std::fs;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::{
    contained_sqlite, load_project_manifest, DbBindingRecord, Error, ProjectRecord, Result,
    ServiceSpec, Store,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DbValue {
    Url,
    Host,
    Port,
    Database,
    User,
    Password,
    SqlitePath,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DbMapping {
    pub service_id: String,
    pub variable: String,
    pub connection_id: Option<String>,
    pub value: DbValue,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbCredentials {
    pub url: String,
    pub password: String,
}

impl fmt::Debug for DbCredentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("DbCredentials([redacted])")
    }
}

pub fn credentials(data_dir: &Path, project: &str, connection: &str) -> Result<DbCredentials> {
    let store = Store::open(data_dir)?;
    let binding = require_binding(&store, project, connection)?;
    let password = password_for(&binding)?;
    Ok(DbCredentials {
        url: connection_url(&binding, &password)?,
        password,
    })
}

pub fn mappings(data_dir: &Path, project: &str) -> Result<Vec<DbMapping>> {
    let store = Store::open(data_dir)?;
    if store.get_project(project)?.is_none() {
        return Err(Error::ProjectNotFound { id: project.into() });
    }
    store.db_mappings(project, None)
}

pub fn add_mapping(
    data_dir: &Path,
    project_id: &str,
    mapping: &DbMapping,
) -> Result<Vec<DbMapping>> {
    let (project, manifest) = load_project_manifest(data_dir, project_id)?;
    let service = manifest.service(&mapping.service_id).ok_or_else(|| {
        Error::InvalidMessage(format!(
            "Service {} is no longer in this project",
            mapping.service_id
        ))
    })?;
    validate_variable(service, &mapping.variable)?;
    let store = Store::open(data_dir)?;
    match (&mapping.connection_id, mapping.value) {
        (None, DbValue::SqlitePath) => {
            sqlite_path(&store, &project)?;
        }
        (Some(id), value) if value != DbValue::SqlitePath => {
            require_binding(&store, project_id, id)?;
        }
        _ => {
            return Err(Error::InvalidMessage(
                "The database value does not match the selected connection".into(),
            ))
        }
    }
    if !store.insert_db_mapping(project_id, mapping)? {
        return Err(Error::InvalidMessage(format!(
            "A database mapping already assigns {} for service {}. Remove it before assigning another value.",
            mapping.variable, mapping.service_id,
        )));
    }
    store.db_mappings(project_id, None)
}

pub fn remove_mapping(
    data_dir: &Path,
    project: &str,
    service: &str,
    variable: &str,
) -> Result<Vec<DbMapping>> {
    let store = Store::open(data_dir)?;
    if store.get_project(project)?.is_none() {
        return Err(Error::ProjectNotFound { id: project.into() });
    }
    store.delete_db_mapping(project, service, variable)?;
    store.db_mappings(project, None)
}

#[derive(Default)]
pub(crate) struct ResolvedDbEnv {
    pub entries: Vec<(String, String)>,
    pub has_credentials: bool,
}

pub fn check_service(
    data_dir: &Path,
    project: &ProjectRecord,
    service: &ServiceSpec,
) -> Result<()> {
    resolve(data_dir, project, service)?;
    Ok(())
}

pub(crate) fn resolve(
    data_dir: &Path,
    project: &ProjectRecord,
    service: &ServiceSpec,
) -> Result<ResolvedDbEnv> {
    let store = Store::open(data_dir)?;
    let mappings = store.db_mappings(&project.id, Some(&service.id))?;
    resolve_mappings(&store, project, service, mappings, true)
}

pub(crate) fn resolve_mappings(
    store: &Store,
    project: &ProjectRecord,
    service: &ServiceSpec,
    mappings: impl IntoIterator<Item = DbMapping>,
    check_reachability: bool,
) -> Result<ResolvedDbEnv> {
    let mut resolved = ResolvedDbEnv::default();
    let mut connections = HashMap::new();
    for mapping in mappings {
        validate_variable(service, &mapping.variable)?;
        let value = match (mapping.value, &mapping.connection_id) {
            (DbValue::SqlitePath, None) => sqlite_path(store, project)?,
            (value, Some(id)) if value != DbValue::SqlitePath => {
                let binding = match connections.entry(id.clone()) {
                    std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                    std::collections::hash_map::Entry::Vacant(entry) => {
                        let binding = require_binding(store, &project.id, id)?;
                        if check_reachability {
                            check_available(store, &binding)?;
                        }
                        entry.insert(binding)
                    }
                };
                resolved.has_credentials |= matches!(value, DbValue::Url | DbValue::Password);
                mapped_network_value(binding, value)?
            }
            _ => {
                return Err(Error::InvalidMessage(
                    "The stored database mapping has an invalid connection type".into(),
                ))
            }
        };
        resolved.entries.push((mapping.variable, value));
    }
    Ok(resolved)
}

fn validate_variable(service: &ServiceSpec, variable: &str) -> Result<()> {
    if variable.len() > 64
        || !variable.starts_with(|c: char| c.is_ascii_uppercase() || c == '_')
        || !variable
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(Error::InvalidMessage("Use an uppercase environment variable name with up to 64 letters, digits or underscores".into()));
    }
    if variable.starts_with("STACKYARD_")
        || [
            "PATH",
            "HOST",
            "PORT",
            "FLASK_RUN_HOST",
            "FLASK_RUN_PORT",
            "VIRTUAL_ENV",
            "PHPRC",
            "PHP_INI_SCAN_DIR",
            "PHP_FCGI_CHILDREN",
            "PHP_FCGI_MAX_REQUESTS",
        ]
        .contains(&variable)
    {
        return Err(Error::InvalidMessage(format!(
            "{variable} is reserved by Stackyard"
        )));
    }
    if service
        .env
        .iter()
        .any(|(key, _)| key.eq_ignore_ascii_case(variable))
    {
        return Err(Error::InvalidMessage(format!(
            "{variable} conflicts with the manifest environment for service {}",
            service.id,
        )));
    }
    Ok(())
}

fn require_binding(store: &Store, project: &str, id: &str) -> Result<DbBindingRecord> {
    store.db_binding(project, id)?.ok_or_else(|| Error::InvalidMessage(
        format!("Database connection {id} is missing from project {project}. Update or remove its service mapping."),
    ))
}

fn sqlite_path(store: &Store, project: &ProjectRecord) -> Result<String> {
    let selection = store.get_sqlite(&project.id)?.ok_or_else(|| {
        Error::InvalidMessage(
            "Select a SQLite file for the project before using its database mapping".into(),
        )
    })?;
    let file = contained_sqlite(Path::new(&project.root), Path::new(&selection.path))?;
    if !file.is_file() {
        return Err(Error::InvalidMessage(
            "The selected SQLite file is missing. Select an existing file again.".into(),
        ));
    }
    Ok(crate::plain_path(file).display().to_string())
}

fn check_available(store: &Store, binding: &DbBindingRecord) -> Result<()> {
    if !binding.external {
        let instance = store
            .get_db_instance(&binding.instance_id)?
            .ok_or_else(|| {
                Error::InvalidMessage(format!(
                    "Managed instance {} is missing for database connection {}",
                    binding.instance_id, binding.connection_id
                ))
            })?;
        if instance.state != "running" {
            return Err(Error::InvalidMessage(format!(
                "Start {} before using database connection {}",
                instance.id, binding.connection_id
            )));
        }
    }
    let port = checked_port(binding)?;
    let reachable =
        |address| TcpStream::connect_timeout(&address, Duration::from_millis(350)).is_ok();
    if !(reachable(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
        || binding.host == "localhost" && reachable(SocketAddr::from((Ipv6Addr::LOCALHOST, port))))
    {
        return Err(Error::InvalidMessage(format!(
            "Database connection {} cannot reach {}:{}",
            binding.connection_id, binding.host, port
        )));
    }
    Ok(())
}

fn checked_port(binding: &DbBindingRecord) -> Result<u16> {
    match (binding.host.as_str(), u16::try_from(binding.port)) {
        ("127.0.0.1" | "localhost", Ok(port)) if port != 0 => Ok(port),
        _ => Err(Error::InvalidMessage(
            "The saved database connection has an invalid loopback endpoint".into(),
        )),
    }
}

fn password_for(binding: &DbBindingRecord) -> Result<String> {
    let password = fs::read_to_string(&binding.secret_path).map_err(|_| Error::InvalidMessage(
        format!("The password for database connection {} is unavailable. Check or reconnect the database.", binding.connection_id),
    ))?;
    if password.contains('\0') {
        return Err(Error::InvalidMessage(
            "The saved database password cannot be passed to a service".into(),
        ));
    }
    Ok(password)
}

fn mapped_network_value(binding: &DbBindingRecord, value: DbValue) -> Result<String> {
    Ok(match value {
        DbValue::Host => binding.host.clone(),
        DbValue::Port => binding.port.to_string(),
        DbValue::Database => binding.database_name.clone(),
        DbValue::User => binding.user_name.clone(),
        DbValue::Password => password_for(binding)?,
        DbValue::Url => connection_url(binding, &password_for(binding)?)?,
        DbValue::SqlitePath => unreachable!("network values are validated before resolution"),
    })
}

fn connection_url(binding: &DbBindingRecord, password: &str) -> Result<String> {
    let scheme = match binding.engine.as_str() {
        "postgres" => "postgresql",
        "mysql" => "mysql",
        _ => {
            return Err(Error::InvalidMessage(
                "This database engine does not have a connection URL".into(),
            ))
        }
    };
    let port = checked_port(binding)?;
    Ok(format!(
        "{scheme}://{}:{}@{}:{port}/{}",
        encode_url_component(&binding.user_name),
        encode_url_component(password),
        binding.host,
        encode_url_component(&binding.database_name)
    ))
}

pub(crate) fn encode_url_component(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_urls_encode_literal_percent_delimiters_and_unicode() {
        let mut binding = DbBindingRecord {
            project_id: "fixture".into(),
            connection_id: "account".into(),
            instance_id: String::new(),
            engine: "mysql".into(),
            host: "127.0.0.1".into(),
            port: 3306,
            database_name: "db".into(),
            user_name: "yard".into(),
            secret_path: String::new(),
            external: true,
        };
        let password = " @:/?#%ß ";
        let components = "yard:%20%40%3A%2F%3F%23%25%C3%9F%20@127.0.0.1";
        assert_eq!(
            connection_url(&binding, password).unwrap(),
            format!("mysql://{components}:3306/db")
        );
        binding.engine = "postgres".into();
        binding.port = 5432;
        assert_eq!(
            connection_url(&binding, password).unwrap(),
            format!("postgresql://{components}:5432/db")
        );
    }
}
