"""Every package the service installs has a pinned version, also those it does not name itself."""
import re
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def key(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def pinned(*files):
    lines = [line.split("#")[0].strip() for file in files for line in (ROOT / file).read_text().splitlines()]
    return {key(name): version for name, version in re.findall(r"^([\w.\-]+)==([\w.]+)$", "\n".join(lines), re.M)}


def brought_by(names):
    """The installed packages the given ones need, by the names of their metadata (without optional extras)."""
    seen, queue = {}, list(names)
    while queue:
        name = key(queue.pop())
        if name in seen:
            continue
        try:
            package = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            continue  # for another system or version of Python
        seen[name] = package.version
        queue += [re.match(r"[\w.\-]+", need).group() for need in package.requires or [] if "extra ==" not in need]
    return seen


def test_every_installed_package_is_pinned():
    for files in (("requirements.txt",), ("requirements.txt", "requirements-dev.txt")):
        pins = pinned(*files)
        assert pins, files
        loose = {name: version for name, version in brought_by(pins).items() if pins.get(name) != version}
        assert not loose, f"закрепите версии в {files[-1]}: " + ", ".join(f"{name}=={version}" for name, version in loose.items())
