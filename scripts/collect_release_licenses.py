#!/usr/bin/env python3
"""Collect source attribution and dependency licenses for the macOS distribution."""

import json
import re
import shutil
import sys
from pathlib import Path


def license_files(directory: Path) -> list[Path]:
    pattern = re.compile(r"^(licen[sc]e|copying|notice|copyright|unlicense)(?:$|[._ -])", re.I)
    return sorted(path for path in directory.iterdir() if path.is_file() and pattern.match(path.name))


def rust_packages(metadata_path: Path, entry: str) -> list[dict]:
    metadata = json.loads(metadata_path.read_text())
    packages = {package["id"]: package for package in metadata["packages"]}
    nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
    remaining = [key for key, package in packages.items() if package["name"] == entry and package["source"] is None]
    if len(remaining) != 1:
        raise ValueError(f"Cannot find release package {entry}")
    seen = set()
    while remaining:
        key = remaining.pop()
        if key in seen:
            continue
        seen.add(key)
        for dependency in nodes[key]["deps"]:
            if any(kind["kind"] is None for kind in dependency["dep_kinds"]):
                remaining.append(dependency["pkg"])
    return [packages[key] for key in seen if packages[key]["source"] is not None]


def supplemental_files(name: str, directory: Path) -> list[Path]:
    if name.startswith(("objc2", "block2", "dispatch2")):
        return [directory / "objc2-LICENSE.md", directory / "MIT-template.txt"]
    if name.startswith("unic-"):
        return sorted(directory.glob("unic-*"))
    if name in {"rmcp", "rmcp-macros"}:
        return [directory / "rmcp-LICENSE.txt"]
    if name == "alloc-stdlib":
        return [directory / "alloc-stdlib-LICENSE.txt"]
    if name == "tauri-plugin":
        return sorted(directory.glob("tauri-plugin-*"))
    if name == "selectors":
        return [directory / "MPL-2.0.txt"]
    if name in {"infer-artifact-lease", "infer-runtime-client"}:
        return [directory / "tauri-plugin-LICENSE-APACHE.txt"]
    return []


def copy_notices(files: list[Path], destination: Path) -> None:
    if not files:
        raise ValueError(f"No license or notice files found for {destination.name}")
    destination.mkdir(parents=True, exist_ok=True)
    for path in files:
        shutil.copy2(path, destination / path.name)


def collect(root: Path, stage: Path, output: Path, core_meta: Path, native_meta: Path) -> None:
    output.mkdir(parents=True, exist_ok=False)
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        shutil.copy2(root / name, output / name)
    shutil.copytree(root / "docs/licenses", output / "provenance")
    shutil.copy2(root / "docs/SHAPE_PROVENANCE.json", output / "provenance/SHAPE_PROVENANCE.json")
    supplemental = root / "docs/licenses/upstream"
    inventory = []

    rust = {
        package["id"]: package
        for metadata, entry in ((core_meta, "vox-cli"), (native_meta, "vox-workbench"))
        for package in rust_packages(metadata, entry)
    }
    for package in sorted(rust.values(), key=lambda p: (p["name"], p["version"])):
        name, version = package["name"], package["version"]
        directory = Path(package["manifest_path"]).parent
        target = output / "rust" / f"{name}-{version}"
        files = license_files(directory)
        if package.get("license_file"):
            files.append(directory / package["license_file"])
        copy_notices(files or supplemental_files(name, supplemental), target)
        inventory.append({
            "ecosystem": "cargo", "name": name, "version": version,
            "license": package.get("license"), "repository": package.get("repository"),
            "source": package["source"],
            "notices": str(target.relative_to(output)),
            "sourceArchive": f"https://crates.io/api/v1/crates/{name}/{version}/download"
            if package["source"].startswith("registry+") else package["source"].removeprefix("git+"),
        })
        if "MPL-2.0" in (package.get("license") or ""):
            shutil.copytree(directory, output / "mpl-source" / target.name)

    frontend = stage / "apps/desktop-web"
    lock = json.loads((frontend / "package-lock.json").read_text())
    for path, record in sorted(lock["packages"].items()):
        if not path or record.get("dev") or not (frontend / path).is_dir():
            continue
        directory = frontend / path
        package = json.loads((directory / "package.json").read_text())
        name, version = package["name"], package["version"]
        target = output / "npm" / f"{name.removeprefix('@').replace('/', '--')}-{version}"
        copy_notices(license_files(directory), target)
        inventory.append({
            "ecosystem": "npm", "name": name, "version": version,
            "license": package.get("license"), "sourceArchive": record.get("resolved"),
            "notices": str(target.relative_to(output)),
        })
        if "MPL-2.0" in (package.get("license") or ""):
            shutil.copytree(directory, output / "mpl-source" / target.name,
                            ignore=shutil.ignore_patterns("node_modules"))

    (output / "dependencies.json").write_text(json.dumps(inventory, indent=2) + "\n")
    print(f"Collected notices for {len(inventory)} release dependencies.")


if __name__ == "__main__":
    if len(sys.argv) != 6:
        sys.exit("Usage: collect_release_licenses.py SOURCE STAGE OUTPUT CORE_METADATA NATIVE_METADATA")
    collect(*(Path(arg) for arg in sys.argv[1:]))
