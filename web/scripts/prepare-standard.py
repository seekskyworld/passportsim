"""Prepare a local stock firmware bundle from the publisher's four-part ZIP."""
import argparse
import gzip
import hashlib
import json
import struct
import zipfile
from pathlib import Path

IMAGE = "passport-standard-090-preview3"
PACKAGE_SHA = "2d31cca94c056f117df470b8e80eb234bdc9350f17e564f5a0f80b58e2a21789"
FLASH_SHA = "edf6f45afb15ea591b2bc2e028d7f466ebacab93905d5d466c0500e1db480728"


def build(package):
    if hashlib.sha256(package.read_bytes()).hexdigest() != PACKAGE_SHA:
        raise ValueError("Expected FoloToy v0.9.0-preview.3 partitions ZIP")
    flash = bytearray(b"\xff" * (8 << 20))
    with zipfile.ZipFile(package) as archive:
        manifest = json.loads(archive.read("firmware-manifest.json"))
        for part in manifest["segments"]:
            data = archive.read(part["file"])
            if hashlib.sha256(data).hexdigest() != part["sha256"]:
                raise ValueError("Bad firmware segment")
            start = part["address"]
            flash[start:start + len(data)] = data
    if hashlib.sha256(flash).hexdigest() != FLASH_SHA:
        raise ValueError("Unexpected flash layout")
    header = (f'[bundle]\nid = "{IMAGE}"\nname = "AI Passport Standard 0.9.0-preview.3"\n'
              f'\n[[file]]\nrole = "flash"\nname = "standard.bin"\nlen = {len(flash)}\n'
              f'sha256 = "{FLASH_SHA}"\n').encode()
    return gzip.compress(b"PEBUNDL1" + struct.pack("<I", len(header)) + header + flash, mtime=0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    args = parser.parse_args()
    target = Path(__file__).resolve().parents[1] / "dist" / (IMAGE + ".pebundle")
    bundle = build(args.package)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(".tmp")
    temp.write_bytes(bundle)
    temp.replace(target)
    print(target)
