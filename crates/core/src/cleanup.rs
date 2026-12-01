//! Review and apply cleanup against the same package ownership rules as removal.

use std::collections::BTreeSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::install::{removable_package, remove_reviewed_package, RemovalTarget};
use crate::{Error, PackageRecord, Result, Store};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub version: String,
    pub path: String,
    pub present: bool,
    pub revision: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Protected {
    pub id: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Review {
    pub items: Vec<Item>,
    pub protected: Vec<Protected>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Selection {
    pub id: String,
    pub revision: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Applied {
    pub removed: Vec<String>,
    pub failures: Vec<Protected>,
}

pub fn preview(data: &Path, store: &Store, busy: bool) -> Result<Review> {
    let mut review = Review {
        items: Vec::new(),
        protected: Vec::new(),
    };
    for package in store
        .list_packages()?
        .into_iter()
        .filter(|item| item.source == "managed" && item.removable)
    {
        match check(data, store, &package, busy) {
            Ok(target) => review.items.push(Item {
                revision: revision(&package, &target)?,
                id: package.id,
                name: package.name,
                version: package.version,
                path: package.path,
                present: target.identity.is_some(),
            }),
            Err(Error::NotRemovable { id, reason }) => {
                review.protected.push(Protected { id, reason })
            }
            Err(error) => return Err(error),
        }
    }
    if serde_json::to_vec(&review).map_err(invalid)?.len() > crate::protocol::MAX_MESSAGE_BYTES / 2
    {
        return Err(invalid("The inventory is too large for this cleanup preview. Review packages individually in Components."));
    }
    Ok(review)
}

pub fn apply(data: &Path, store: &Store, busy: bool, selected: &[Selection]) -> Result<Applied> {
    if selected.is_empty() {
        return Err(invalid("Select packages from the cleanup preview."));
    }
    let mut ids = BTreeSet::new();
    let mut approved = Vec::new();
    for item in selected {
        if !ids.insert(&item.id) {
            return Err(invalid("Select each package once."));
        }
        let package = store
            .get_package(&item.id)?
            .ok_or_else(|| stale(&item.id))?;
        let target = match check(data, store, &package, busy) {
            Ok(target) => target,
            Err(Error::NotRemovable { reason, .. }) => {
                return Err(invalid(format!(
                    "{}: {reason}. Preview cleanup again.",
                    item.id
                )))
            }
            Err(error) => return Err(error),
        };
        if item.revision != revision(&package, &target)? {
            return Err(stale(&item.id));
        }
        approved.push((package, target));
    }

    // Check all the reviewed selections before removing any directory. Each
    // removal then rechecks its own file identity and references at the point of use.
    let mut result = Applied {
        removed: Vec::new(),
        failures: Vec::new(),
    };
    for (package, target) in approved {
        match remove_reviewed_package(data, store, &package, &target) {
            Ok(()) => result.removed.push(package.id),
            Err(error) => result.failures.push(Protected {
                id: package.id,
                reason: error.to_string(),
            }),
        }
    }
    Ok(result)
}

fn check(data: &Path, store: &Store, package: &PackageRecord, busy: bool) -> Result<RemovalTarget> {
    if busy {
        return Err(Error::NotRemovable {
            id: package.id.clone(),
            reason: "a background operation is using Stackyard resources".into(),
        });
    }
    removable_package(data, store, package)
}

fn revision(package: &PackageRecord, target: &RemovalTarget) -> Result<String> {
    let bytes = serde_json::to_vec(&(package, &target.identity)).map_err(invalid)?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

pub(crate) fn active_package_family(store: &Store, package: &PackageRecord) -> Result<bool> {
    if package.name == "apache" {
        return Ok(!store.list_publications()?.is_empty());
    }
    // Running project records do not pin their launch-time selections and
    // manifests can change while a service runs. Keep runtime and tool files
    // while any engine-owned service can still use them.
    Ok(
        matches!(package.kind.as_str(), "runtime" | "tool" | "php-extension")
            && !store.active_processes()?.is_empty(),
    )
}

fn invalid(detail: impl ToString) -> Error {
    Error::InvalidMessage(detail.to_string())
}

fn stale(id: &str) -> Error {
    invalid(format!(
        "{id} changed since the review. Preview cleanup again."
    ))
}
