# Measurements

Taken on 23 December 2026 with version 0.1.0. We only read these projects. None of their code was run, and no issues or pull requests were opened.

Nothing was tested in an engine. "Right" below means: the call, the class or the missing setting is really there, on the engine class the rule is about, and the project's version is one the rule applies to. It does not mean that somebody upgraded the project and saw it break.

## What was tested

560 public repositories, found with GitHub's search: games, demos, tutorials and add-ons. We split them in halves. The first half was used to find and fix mistakes. The other half, plus 147 of the Godot repositories that we only fetched at the end, stayed unseen until the rules were done.

| | Godot | Unity |
| :-- | --: | --: |
| Projects checked in the first half | 73 | 112 |
| Unseen projects checked | 249 | 100 |
| Files read in all of them | 41,874 | 45,109 |

One repository can hold several projects. The Godot repositories had 227 more that were not checked: 169 are for Godot 3, 37 do not say which version they use, and 21 are already on 4.8.

Each project was checked from its own version to the newest one the rules cover, Godot 4.8 and Unity 6.7.

## On unseen projects

This is the first run on projects that bumpdamage had never seen.

| | Godot | Unity |
| :-- | --: | --: |
| Reports | 423 | 890 |
| of those: breaks | 10 | 295 |
| of those: silent changes | 294 | 41 |
| of those: on the way out | 119 | 554 |
| Wrong | 5 | 0 found |
| Projects with nothing to report | 166 | 28 |

How we looked:

- **Unity:** we read the line of every report that says something breaks or silently changes (336), and 130 random ones of the 554 deprecations. In doubtful cases we opened the file. We found no wrong one. That is not proof that there is none.
- **Godot:** we read all 69 reports of the rarer rules. The four most common rules (354 reports) were checked with a second, much simpler script, and we read about half of them.

The 5 wrong ones were all the same mistake. The glow rule said that glow gets brighter, but in the Compatibility renderer the same change makes it dimmer. That is a rule of its own now. Another 6 reports were right but useless: they repeated a `TileMap` for a scene that only uses another scene. These are gone too.

"Right" also does not mean that it matters in that project. `duplicate(true)` only behaves differently when the resource points to other files, for example, and we cannot see that from the line.

## In the first half

These projects helped us to find mistakes, so their numbers are flattering and we do not give a percentage. What went wrong there, before we fixed it:

- `Image`, `Button` and `TreeView` exist in more than one Unity namespace. The wrong ones were reported.
- `#if UNITY_6000_0_OR_NEWER` was ignored, so code that is already ready for the new version was reported.
- Projects that call one of their own classes `MonoBehaviour` or `Component` confused the types.
- Every project has default settings for Android and iOS, also when it is never built for them.

## What it misses

We compared some rules with a plain text search on the unseen projects:

| Rule | Text search | Reported | The rest |
| :-- | --: | --: | :-- |
| `FindObjectOfType` | 215 | 203 | 5 are inside `#if` blocks that the new version skips, 2 are commented out, 5 are methods of other classes with the same name |
| `GetInstanceID` | 208 | 198 | 1 real miss, which is fixed. 5 are commented out, 2 are inside `#if` blocks that the new version skips, 2 are declarations |
| `draw_line` and similar, antialiased | 95 | 94 | belongs to an add-on, so it is right to leave it out |
| `DirectionalLight3D` nodes that keep the default | 93 | 93 | |

So it finds most of what its rules describe, as long as the type can be followed. What the rules do not describe is not reported at all, and we do not know how much that is.

## Rules that never found anything

26 of the 47 Godot rules and 13 of the 38 Unity rules did not match in any of the 534 projects. For the Godot rules we searched for the names as text and found no place that was missed. They are about rare calls, or the projects are newer than the change. These rules are only tested on our own small examples:

- **Godot:** `path-follow-lookahead`, `navigation-agent-properties`, `navigation-obstacle-radius`, `navigation-obstacle-default`, `navigation-server-agents`, `editor-preview-generator`, `graph-edit-renames`, `graph-node-slots`, `tilemap-quadrant-size`, `skeleton-bone-pose-changed`, `navigation-region-avoidance`, `translation-parser-plugin`, `node-get-rpc-config`, `rendering-server-interpolation`, `rich-text-image-percent`, `spectrum-analyzer-tap-back`, `image-compress-astc`, `node3d-world-callbacks`, `font-outline-color`, `auto-translate-inherit`, `decal-modulate`, `curve-range`, `rich-text-image-size`, `audio-area-mask`, `jolt-world-boundary`, `animation-player-active`
- **Unity:** `terrain-tools-namespace`, `keystore-passwords`, `material-from-text`, `urp-setup-render-passes`, `model-importer-names`, `playable-delay`, `audio-arrays`, `audio-setup`, `screen-keyboard-touches`, `force-with-acceleration`, `bundled-system-dlls`, `web-request-post`, `navmesh-query`

## Names that Godot takes

Added on 24 December 2026.

**In the engine.** For each kind of clash we first tried in Godot 4.0, 4.2, 4.3, 4.4 and 4.8 what really happens. Then a script picked 240 names at random from the table of names that changed after 4.0, and wrote a small script for each: a variable, constant, signal or function with that name, on the class it belongs to, some of them with one argument too many. Godot 4.3 and Godot 4.8 checked each script. In 132 cases it loads in 4.3 and not in 4.8. bumpdamage said the same in all 240.

**On public projects.** 735 repositories, of which 471 projects are on Godot 4.0 to 4.7. The new checks reported 13 places in 13 projects: 9 clashes with a new class (8 of them `Logger`), 3 calls to `FileAccess.get_as_text(true)`, and one `get_gravity()`. We read all of them and they are right. None of these projects was opened in an engine. The first run also reported 50 members as gone that had only moved to a parent class. That is fixed.

**What it does not see.** It compares names, not types, so a function with the right number of arguments and a wrong return type is not reported when you switched off the warning for overridden functions. In `addons/` Godot does not show that warning, so there only a different number of arguments counts. If you changed which folders Godot excludes, this can be wrong.
