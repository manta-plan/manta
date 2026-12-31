"""Check the exact datarecord pins used by the services and the block image."""

import re
import sys
import tomllib
from pathlib import Path


def datarecord_pin(path: Path) -> str:
    manifest = tomllib.loads(path.read_text(encoding="utf-8"))
    if path.name == "pixi.toml":
        dependency = manifest["feature"]["pypsa"]["pypi-dependencies"]["datarecord"]
        pins = [dependency["version"] if isinstance(dependency, dict) else dependency]
    else:
        project = manifest["project"]
        requirements = (
            project["optional-dependencies"]["run"] if path.parent.name == "playbook" else project["dependencies"]
        )
        pins = [
            match[1]
            for requirement in requirements
            if (match := re.fullmatch(r"datarecord\b(?:\[[^]]+\])?\s*(.*)", requirement, re.I))
        ]
    if len(pins) != 1 or not (match := re.fullmatch(r"==\s*([\w.+!-]+)", pins[0])):
        raise ValueError(f"expected a single exact datarecord pin, found {pins}")
    return match[1]


def main() -> int:
    versions = set()
    for package in ("backend", "datarecord-session", "playbook", "playbook-library"):
        path = Path(package) / ("pixi.toml" if package == "playbook-library" else "pyproject.toml")
        try:
            version = datarecord_pin(path)
        except (KeyError, OSError, ValueError, TypeError) as error:
            sys.exit(f"{path}: cannot read datarecord pin: {error}")
        print(f"{path}: datarecord=={version}")
        versions.add(version)
    if len(versions) != 1:
        sys.exit("Use the same datarecord version in all four manifests.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
