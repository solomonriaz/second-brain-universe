# Second Brain Universe

Explore your Obsidian vault as a rotating star map around a black hole. Notes become stars, links connect them, and top-level folders form clusters.

## Install on desktop

1. Download [the plugin ZIP](https://github.com/solomonriaz/second-brain-universe/releases/latest/download/second-brain-universe.zip) and unzip it.
2. Place the extracted `second-brain-universe` folder inside your vault’s `.obsidian/plugins/` directory. Keep the `engine/` folder next to `main.js`.
3. Restart Obsidian and enable **Second Brain Universe** under **Settings → Community plugins**.

The map opens on startup. Use the orbit icon in the ribbon or run **Open Second Brain** to return to it. Drag to rotate, scroll to zoom, and select a star to read a note. Press **/** to search. Choose **Open in editor** to edit the note in Obsidian.

## What appears on the map

The plugin reads Markdown locally and rebuilds the map when notes change. It displays up to 800 notes in six clusters. When there are more than six folders, smaller folders share the **Other** cluster. Files over 1 MB and paths containing hidden folders, node_modules or dist are skipped. The plugin also applies dark styling to the Obsidian workspace while enabled.

## Source and credits

The repository is the plugin folder. No build step is required. The Obsidian integration lives in `main.js` and the visualization lives in `engine/`.

Released under the [MIT license](LICENSE.txt). The renderer adapts [second-brain-black-hole](https://github.com/williamwasen/second-brain-black-hole) by williamwasen. The bundled [markdown-it](https://github.com/markdown-it/markdown-it) library includes its [MIT notice](engine/LICENSE-markdown-it.txt).
