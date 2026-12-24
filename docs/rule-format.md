# Rule format

The rules are in `rules/godot.json` and `rules/unity.json`. The scanners turn each file into facts, such as "`get_rpc_config` is called on a Node". A rule says which facts it is about. `schema/rules.schema.json` describes every field, and most editors use it to complete and check what you type.

```json
{
  "id": "directional-light-specular",
  "title": "Highlights from the sun get twice as strong",
  "changed": "4.4",
  "undocumented": true,
  "match": [{ "object": "DirectionalLight3D", "lacks": ["light_specular"] }],
  "fix": "The default of light_specular on DirectionalLight3D went from 0.5 to 1. Set `light_specular = 0.5` to keep the look.",
  "sources": [{ "title": "Godot source, 4.4", "url": "https://github.com/godotengine/godot/blob/4.4-stable/scene/3d/light_3d.cpp" }],
  "evidence": [{ "class": "DirectionalLight3D", "default": ["light_specular", "0.5", "1.0"] }],
  "tests": { "hit": [{ "a.tscn": "..." }], "miss": [{ "a.tscn": "..." }] }
}
```

## Versions

| Field | Meaning | Shown under |
| :-- | :-- | :-- |
| `removed` | First version where it no longer compiles or exists | Breaks |
| `changed` | First version where the same code does something else. A list when it changed more than once | Changes without an error |
| `deprecated` | First version that warns | Still works, but is on its way out |

A rule applies when the project is older than that version and the target is not. When more than one applies, the first in this table wins. Only the first two numbers of a version count.

`"automatic": true` means that the engine rewrites the code by itself. These places are only counted, unless you pass `--all`.

## Matching

One entry of `match` has to fit. Fields inside an entry all have to fit.

| Entry | Finds |
| :-- | :-- |
| `{ "member": "drag", "on": "Rigidbody" }` | A property or method on that class or a child of it. More fields: `args`, `called`, `written`, `after`, `notOn`, `loose` |
| `{ "define": "_enter_world", "on": "Node3D" }` | A method that the project overrides |
| `{ "type": "PhysicMaterial" }` | A class name in the code. More fields: `generic`, `madeFrom` |
| `{ "object": "Environment", "has": { "glow_enabled": "^true$" }, "lacks": ["glow_intensity"] }` | A node or resource in a scene or resource file. `lacks` means that the default counts. More fields: `parent`, `parentOf` |
| `{ "setting": "input/*", "matches": "..." }` | A project setting |
| `{ "package": "com.unity.cinemachine", "below": "3.0" }` | An entry in `manifest.json` |
| `using`, `symbol`, `attribute`, `text`, `file` | A C# namespace, a name in an `#if` line, a C# attribute, a line of a shader, a file |

`when` and `unless` look at the whole project, `whenFile` and `unlessFile` at the same file. The glow rule uses `unless` to skip projects with the Compatibility renderer.

When the type of an object is unknown, nothing is reported. Set `"loose": true` only for names that no other library uses.

## Evidence

`npm run verify-rules` downloads the source of the release before and after each version number and looks for the change itself. The first run downloads about 2 GB into `.cache`. The forms of `evidence` are at the top of `scripts/verify-rules.mjs`. Write `"evidence": "docs"` when only the documentation says so, for example for closed parts of Unity. Use `docsOnly` when that is true for some of the version numbers.

Please do not skip this step for the parts that can be checked. Guides leave things out: six of the Godot rules are about changes that the upgrade guide does not mention.

## Names without a rule

[data/godot-names.json](../data/godot-names.json) lists every class and member of Godot that is not the same in all releases. Names that are taken, gone or called with other arguments need no rule. Write one when there is a replacement to point to. Where a rule finds something, the table stays silent about that line.

## Adding a rule

1. Add it to the JSON file, with at least one example that has to match and one similar that must not.
2. Run `npm test` and `npm run verify-rules -- your-rule-id`.
3. If you can, run it on a real project and look at what it finds.

After a new engine release, add it to `RELEASES` in `scripts/sources.mjs`, run `node scripts/build-types.mjs` and `npm run build-names` to refresh the lists in `data/`, and raise `latest` in the rule file once the changes of that release are in.
