use std::fs;
use std::path::PathBuf;

use crate::models::{AppConfig, AppError};

const CONFIG_FILE_NAME: &str = "config.json";

pub struct ConfigStore {
    path: PathBuf,
}

impl ConfigStore {
    pub fn new(config_dir: PathBuf) -> Result<Self, AppError> {
        fs::create_dir_all(&config_dir)?;
        Ok(Self {
            path: config_dir.join(CONFIG_FILE_NAME),
        })
    }

    pub fn load(&self) -> AppConfig {
        match fs::read_to_string(&self.path) {
            Ok(content) => {
                let mut cfg = serde_json::from_str::<AppConfig>(&content).unwrap_or_default();
                let mut migrated = false;
                for repo in &mut cfg.repos {
                    let clean = crate::git::operations::strip_windows_verbatim_prefix(&repo.path);
                    if clean != repo.path {
                        repo.path = clean;
                        migrated = true;
                    }
                }
                if migrated {
                    let _ = self.save(&cfg);
                }
                cfg
            }
            Err(_) => AppConfig::default(),
        }
    }

    pub fn save(&self, config: &AppConfig) -> Result<(), AppError> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(config)?;
        let tmp_path = self.path.with_extension("json.tmp");
        fs::write(&tmp_path, json)?;
        fs::rename(&tmp_path, &self.path)?;
        Ok(())
    }
}
