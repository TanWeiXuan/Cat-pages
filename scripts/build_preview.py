"""Pack a local preview from this checkout and a sibling Cat catalogue."""

import base64
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
docs = root / "docs"
repo = root.parent / "Cat"


def embed(path, mime):
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{data}"


def main():
    cats = json.loads((repo / "cats.json").read_text())
    assets = {"cats": cats}
    for pose in ["sitting", "standing"]:
        file = f"cat_{pose}_template.png"
        assert (docs / file).read_bytes() == (
            repo / "cat_templates" / file
        ).read_bytes()
        assets[pose] = embed(docs / file, "image/png")
    for cat in cats:
        thumbnail = Path(cat["thumbnail"])
        if (
            thumbnail.is_absolute()
            or ".." in thumbnail.parts
            or thumbnail.suffix != ".jpg"
        ):
            raise ValueError(thumbnail)
        assets[cat["thumbnail"]] = embed(repo / thumbnail, "image/jpeg")
    page = (docs / "index.html").read_text()
    font = embed(docs / "nunito.woff2", "font/woff2")
    style = (docs / "style.css").read_text().replace("nunito.woff2", font)
    page = page.replace(
        '<link rel="stylesheet" href="style.css" />', f"<style>{style}</style>"
    )
    encoded = json.dumps(assets, separators=(",", ":")).replace("<", r"\u003c")
    page = page.replace(
        '<script src="ink.js"></script>',
        f"<script>window.assets={encoded};</script>\n<script>{(docs / 'ink.js').read_text()}</script>",
    )
    page = page.replace(
        '<script src="script.js"></script>',
        f"<script>{(docs / 'script.js').read_text()}</script>",
    )
    if '<script src=' in page or '<link rel="stylesheet"' in page:
        raise ValueError("The preview still references external scripts or styles")
    license = (docs / "nunito-LICENSE.txt").read_text()
    (root.parent / "Cat-editor-preview.html").write_text(
        page + f"\n<!-- Nunito Sans\n{license}\n-->\n"
    )


if __name__ == "__main__":
    main()
