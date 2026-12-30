# Sqr7 · Interactive menu

A browser-only interactive preview of the Sqr7 interface. The tab structure, control names, ranges and choices are extracted from the author's Lua script. No Roblox scripts, remote calls, executor code or game actions are included or executed by this site.

## Open

Open `index.html` in a browser, or serve this directory with any static web server. The published version uses GitHub Pages, with the repository root as the site source.

## Interactions

- 12 primary tabs, nested tabs and collapsible panels.
- Global search (`Ctrl+K`), switches, sliders, dropdowns, color pickers and key capture.
- Local browser persistence, editable theme, named demo profiles and JSON import/export.
- Responsive phone/desktop layout, keyboard focus and reduced-motion support.

Profiles use a separate `sqr7-preview` format. They are demonstration settings, not live Roblox configurations.

## Update the preview

With Node.js and the official Luau `luau-ast` tool installed, run:

```text
node build-menu.cjs "path/to/your-script.lua" "path/to/luau-ast.exe"
```

Only `menu-data.js` is generated. The input Lua script is read as syntax data and is never executed or copied into the repository. Review and commit the updated metadata along with any desired interface changes.

## Project

Sqr7 by Cruise. Community: https://discord.gg/6UcUgnzFJP

This is the Sqr7 interface preview. It is not affiliated with Roblox Corporation or the reference demo of another project.
