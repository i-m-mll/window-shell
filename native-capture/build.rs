use std::{env, fs, path::Path};

const LIMITS: [&str; 2] = ["PICTURE_MAX_PIXELS", "PICTURE_MAX_BYTES"];

fn main() {
    let file = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../notes/limits.ts");
    println!("cargo:rerun-if-changed={}", file.display());
    let source = fs::read_to_string(&file)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", file.display()));
    let stated: Vec<(String, u64)> = source
        .lines()
        .filter_map(|line| line.trim().strip_prefix("export const "))
        .map(|statement| {
            let parsed = statement.split_once('=').and_then(|(name, value)| {
                let value = value.trim().strip_suffix(';')?.replace('_', "");
                Some((name.trim().to_owned(), value.parse().ok()?))
            });
            parsed.unwrap_or_else(|| {
                panic!(
                    "{} must state `export const NAME = <integer>;`, found {statement:?}",
                    file.display()
                )
            })
        })
        .collect();
    let constants: String = LIMITS
        .iter()
        .map(|limit| {
            let values: Vec<u64> = stated
                .iter()
                .filter(|(name, _)| name == limit)
                .map(|(_, value)| *value)
                .collect();
            let [value] = values[..] else {
                panic!(
                    "{} must state {limit} exactly once, found {}",
                    file.display(),
                    values.len()
                );
            };
            format!("pub const {limit}: u64 = {value};\n")
        })
        .collect();
    fs::write(
        Path::new(&env::var("OUT_DIR").unwrap()).join("limits.rs"),
        constants,
    )
    .unwrap();
}
