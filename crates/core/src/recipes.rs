//! Versioned, source-based project starters. These fixtures are intentionally
//! embedded so creation never depends on a latest-version generator.

use crate::{Error, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecipeInfo {
    pub id: String,
    pub version: u32,
    pub title: String,
    pub runtime: String,
    pub managers: Vec<String>,
    pub network: String,
    pub hot_reload: String,
    pub windows: String,
    pub macos: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderedRecipe {
    pub files: Vec<(String, Vec<u8>)>,
    pub install_command: Vec<String>,
    pub launch_command: Vec<String>,
}

struct Definition {
    info: RecipeInfo,
    files: &'static [(&'static str, &'static [u8])],
}

const NODE_NPM: &[(&str, &[u8])] = &[
    (
        "package.json",
        include_bytes!("../../../fixtures/starters/node-http/npm/package.json"),
    ),
    (
        "package-lock.json",
        include_bytes!("../../../fixtures/starters/node-http/npm/package-lock.json"),
    ),
    (
        "server.js",
        include_bytes!("../../../fixtures/starters/node-http/server.js"),
    ),
    (
        "stackyard.toml",
        include_bytes!("../../../fixtures/starters/node-http/npm/stackyard.toml"),
    ),
];
const NODE_PNPM: &[(&str, &[u8])] = &[
    (
        "package.json",
        include_bytes!("../../../fixtures/starters/node-http/pnpm/package.json"),
    ),
    (
        "pnpm-lock.yaml",
        include_bytes!("../../../fixtures/starters/node-http/pnpm/pnpm-lock.yaml"),
    ),
    (
        "server.js",
        include_bytes!("../../../fixtures/starters/node-http/server.js"),
    ),
    (
        "stackyard.toml",
        include_bytes!("../../../fixtures/starters/node-http/pnpm/stackyard.toml"),
    ),
];
const NEXT: &[(&str, &[u8])] = &[
    (
        "package.json",
        include_bytes!("../../../fixtures/starters/next-app/package.json"),
    ),
    (
        "pnpm-lock.yaml",
        include_bytes!("../../../fixtures/starters/next-app/pnpm-lock.yaml"),
    ),
    (
        "app/layout.js",
        include_bytes!("../../../fixtures/starters/next-app/app/layout.js"),
    ),
    (
        "app/page.js",
        include_bytes!("../../../fixtures/starters/next-app/app/page.js"),
    ),
    (
        "stackyard.toml",
        include_bytes!("../../../fixtures/starters/next-app/stackyard.toml"),
    ),
];
const FLASK: &[(&str, &[u8])] = &[
    (
        ".gitignore",
        include_bytes!("../../../fixtures/starters/python.gitignore"),
    ),
    (
        "app.py",
        include_bytes!("../../../fixtures/starters/flask-app/app.py"),
    ),
    (
        "requirements.txt",
        include_bytes!("../../../fixtures/starters/flask-app/requirements.txt"),
    ),
    (
        "stackyard.toml",
        include_bytes!("../../../fixtures/starters/flask-app/stackyard.toml"),
    ),
];
const FASTAPI: &[(&str, &[u8])] = &[
    (
        ".gitignore",
        include_bytes!("../../../fixtures/starters/python.gitignore"),
    ),
    (
        "app.py",
        include_bytes!("../../../fixtures/starters/fastapi-app/app.py"),
    ),
    (
        "dev.py",
        include_bytes!("../../../fixtures/starters/fastapi-app/dev.py"),
    ),
    (
        "requirements.txt",
        include_bytes!("../../../fixtures/starters/fastapi-app/requirements.txt"),
    ),
    (
        "stackyard.toml",
        include_bytes!("../../../fixtures/starters/fastapi-app/stackyard.toml"),
    ),
];

fn definition(id: &str, manager: &str) -> Option<Definition> {
    let (runtime, managers, network, hot_reload, files) = match (id, manager) {
        ("node-http", "npm") => (
            "node",
            vec!["npm"],
            "This starter has no registry dependencies. A managed runtime may need a download.",
            "Node --watch restarts on source changes",
            NODE_NPM,
        ),
        ("node-http", "pnpm") => (
            "node",
            vec!["pnpm"],
            "This starter has no registry dependencies. Managed components may need downloads.",
            "Node --watch restarts on source changes",
            NODE_PNPM,
        ),
        ("next-app", "pnpm") => (
            "node",
            vec!["pnpm"],
            "Install pinned Next.js packages from the registry or a populated pnpm store.",
            "Next dev provides Fast Refresh",
            NEXT,
        ),
        ("flask-app", "pip") => (
            "python",
            vec!["pip"],
            "Install pinned direct requirements from the Python package index or a populated wheel cache.",
            "Flask debug reloader restarts on source changes",
            FLASK,
        ),
        ("fastapi-app", "pip") => (
            "python",
            vec!["pip"],
            "Install pinned direct requirements from the Python package index or a populated wheel cache.",
            "The starter restarts Uvicorn when app.py changes",
            FASTAPI,
        ),
        _ => return None,
    };
    Some(Definition {
        info: RecipeInfo {
            id: id.into(),
            version: if id == "node-http" { 1 } else { 2 },
            title: match id {
                "node-http" => "Node HTTP",
                "next-app" => "Next.js",
                "flask-app" => "Flask",
                _ => "FastAPI",
            }
            .into(),
            runtime: runtime.into(),
            managers: managers.into_iter().map(str::to_owned).collect(),
            network: network.into(),
            hot_reload: hot_reload.into(),
            windows:
                "Windows 10 x64 runtime pins verified. See Stage 11 acceptance for starter results."
                    .into(),
            macos: "Recipe source is portable; native macOS 14.5 arm64 acceptance pending".into(),
        },
        files,
    })
}

pub fn recipes() -> Vec<RecipeInfo> {
    let mut items = [
        ("node-http", "npm"),
        ("next-app", "pnpm"),
        ("flask-app", "pip"),
        ("fastapi-app", "pip"),
    ]
    .into_iter()
    .filter_map(|(id, manager)| definition(id, manager).map(|entry| entry.info))
    .collect::<Vec<_>>();
    items[0].managers = vec!["npm".into(), "pnpm".into()];
    items
}

/// Render a starter using a project title that can also serve as its folder name.
pub fn render_recipe(id: &str, manager: &str, name: &str) -> Result<RenderedRecipe> {
    let derived_id = crate::create::derived_project_id(name)?;
    render_named_recipe(id, manager, derived_id.as_deref().unwrap_or(name), name)
}

pub(crate) fn render_named_recipe(
    id: &str,
    manager: &str,
    project_id: &str,
    name: &str,
) -> Result<RenderedRecipe> {
    let entry = definition(id, manager).ok_or_else(|| {
        Error::InvalidMessage(format!("unsupported recipe/manager: {id}/{manager}"))
    })?;
    let title_literal = serde_json::Value::String(name.into()).to_string();
    let quoted_name = &title_literal[1..title_literal.len() - 1];
    let files: Vec<_> = entry
        .files
        .iter()
        .map(|(path, bytes)| {
            let template = String::from_utf8_lossy(bytes);
            let marker = "__STACKYARD_NAME__";
            let content = match *path {
                _ if name == project_id => template.replace(marker, name),
                "stackyard.toml" => {
                    let display_name = toml_edit::Value::from(name);
                    template.replace(
                        &format!("name = \"{marker}\""),
                        &format!("name = \"{project_id}\"\ndisplay_name = {display_name}"),
                    )
                }
                "package.json" | "package-lock.json" => template.replace(marker, project_id),
                "app/page.js" => template.replace(marker, &format!("{{{title_literal}}}")),
                // Flask returns HTML here. The other markup characters are rejected in folder names.
                "app.py" if id == "flask-app" => {
                    template.replace(marker, &quoted_name.replace('&', "&amp;"))
                }
                _ => template.replace(marker, quoted_name),
            };
            ((*path).to_string(), content.into_bytes())
        })
        .collect();
    let install_command = match manager {
        "npm" => vec!["npm".into(), "ci".into()],
        "pnpm" => vec!["pnpm".into(), "install".into(), "--frozen-lockfile".into()],
        "pip" => vec![
            "python".into(),
            "-m".into(),
            "pip".into(),
            "install".into(),
            "-r".into(),
            "requirements.txt".into(),
        ],
        _ => unreachable!("definition validates manager"),
    };
    let manifest_bytes = &files
        .iter()
        .find(|(path, _)| path == "stackyard.toml")
        .ok_or_else(|| Error::InvalidMessage("Recipe has no launch manifest".into()))?
        .1;
    let manifest = std::str::from_utf8(manifest_bytes)
        .map_err(|error| Error::InvalidMessage(format!("Recipe manifest is not UTF-8: {error}")))?;
    let launch_command = crate::parse_manifest(manifest)?
        .service("web")
        .ok_or_else(|| Error::InvalidMessage("Recipe has no web service".into()))?
        .command
        .clone();
    Ok(RenderedRecipe {
        files,
        install_command,
        launch_command,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_starter_matches_the_import_fixture_dependencies() {
        let generated = render_recipe("next-app", "pnpm", "hello-next").unwrap();
        let files: std::collections::BTreeMap<_, _> = generated.files.into_iter().collect();
        let manifest: serde_json::Value = serde_json::from_slice(&files["package.json"]).unwrap();
        let import: serde_json::Value =
            serde_json::from_slice(include_bytes!("../../../fixtures/next-app/package.json"))
                .unwrap();
        assert_eq!(manifest["dependencies"], import["dependencies"]);
        assert_eq!(
            files["pnpm-lock.yaml"],
            include_bytes!("../../../fixtures/next-app/pnpm-lock.yaml")
        );
    }

    #[test]
    fn every_generated_manifest_parses_and_names_are_safe() {
        assert_eq!(recipes().len(), 4);
        assert_eq!(recipes()[0].managers, ["npm", "pnpm"]);
        for (id, manager) in [
            ("node-http", "npm"),
            ("node-http", "pnpm"),
            ("next-app", "pnpm"),
            ("flask-app", "pip"),
            ("fastapi-app", "pip"),
        ] {
            let rendered = render_recipe(id, manager, "hello-app").unwrap();
            let manifest = rendered
                .files
                .iter()
                .find(|(path, _)| path == "stackyard.toml")
                .unwrap();
            let text = std::str::from_utf8(&manifest.1).unwrap();
            let parsed = crate::manifest::parse_manifest(text).unwrap();
            assert_eq!(parsed.schema, 2);
            assert_eq!(parsed.scopes[0].id, "app");
            assert_eq!(parsed.services[0].id, "web");
            assert!(parsed.services[0].is_http_endpoint());
            assert!(text.contains("port = \"auto\""));
            assert!(!text.contains("__STACKYARD_NAME__"));
        }
        assert!(render_recipe("node-http", "npm", "../escape").is_err());
    }

    #[test]
    fn display_name_renders_as_text_and_package_names_remain_valid() {
        let display_name = "Café {North} & O'Brien";
        for (id, manager) in [
            ("node-http", "npm"),
            ("node-http", "pnpm"),
            ("next-app", "pnpm"),
            ("flask-app", "pip"),
            ("fastapi-app", "pip"),
        ] {
            let rendered = render_recipe(id, manager, display_name).unwrap();
            let files: std::collections::BTreeMap<_, _> = rendered.files.into_iter().collect();
            let manifest =
                crate::parse_manifest(std::str::from_utf8(&files["stackyard.toml"]).unwrap())
                    .unwrap();
            assert_eq!(manifest.display_name(), display_name);
            assert_ne!(manifest.name, display_name);
            if let Some(package) = files.get("package.json") {
                let package: serde_json::Value = serde_json::from_slice(package).unwrap();
                assert_eq!(package["name"], manifest.name);
            }
            if let Some(lock) = files.get("package-lock.json") {
                let lock: serde_json::Value = serde_json::from_slice(lock).unwrap();
                assert_eq!(lock["name"], manifest.name);
                assert_eq!(lock["packages"][""]["name"], manifest.name);
            }
            match id {
                "node-http" => assert!(std::str::from_utf8(&files["server.js"])
                    .unwrap()
                    .contains(display_name)),
                "next-app" => assert!(std::str::from_utf8(&files["app/page.js"])
                    .unwrap()
                    .contains(&format!("{{\"{display_name}\"}}"))),
                "flask-app" => assert!(std::str::from_utf8(&files["app.py"])
                    .unwrap()
                    .contains("Café {North} &amp; O'Brien")),
                "fastapi-app" => assert!(std::str::from_utf8(&files["app.py"])
                    .unwrap()
                    .contains(display_name)),
                _ => unreachable!(),
            }
        }
    }
}
