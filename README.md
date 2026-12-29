<div align="center">

<h1>bumpdamage 💥</h1>

<p align="center">
  <img src="https://img.shields.io/badge/godot-4.0%20to%204.8-478cbf?style=for-the-badge" alt="godot: 4.0 to 4.8">
  <img src="https://img.shields.io/badge/unity-2020.3%20to%206.7-30363d?style=for-the-badge" alt="unity: 2020.3 to 6.7">
  <img src="https://img.shields.io/badge/rules-85-b3261e?style=for-the-badge" alt="rules: 85">
  <img src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge" alt="node: 20+">
  <img src="https://img.shields.io/badge/license-MIT-30363d?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.zh-TW.md">繁體中文</a></h3>

Before you upgrade a Godot or Unity project, see <b>which places break</b><br>
and which ones <b>silently behave differently</b>.

<br>

![A small Godot project checked from 4.3 to 4.8: two places break and four change without an error, each with the file, the line and what to do](docs/run.png)

</div>

The compiler tells you about calls that are gone. It says nothing when the sun in every scene gets twice as strong, because the default of a property changed and your scene file never mentioned it. bumpdamage reads your scripts, scenes, resources, shaders and settings, and lists both kinds with the file, the line and what to do.

You do not need to have the engine installed. Your project is only read, never changed or run, and nothing leaves your computer.

> [!IMPORTANT]
> This is a first version, and nobody has tried it by hand yet. The rules were compared with the source code of the engines and tried on public projects. Only the check for names was tested inside Godot, and nothing inside Unity, see [below](#what-has-not-been-checked-).

## Features 🎯

- [x] **Things that break:** calls, classes and settings that are gone
- [x] **Things that change without an error**, such as new defaults
- [x] **Names that Godot takes:** your `class_name Logger` stops loading in 4.5
- [x] **What to do**, and a link to the official note or the engine's source, for every finding
- [x] **47 rules for Godot, 38 for Unity**, and a table of all 1,108 Godot classes
- [x] **Follows types**, so your own method with the same name is left alone
- [x] **JSON output and exit codes** for scripts

## Requirements 📦

| You need | For |
| :-- | :-- |
| Node 20 or newer | Everything |
| A Godot 4 project, or a Unity project from 2020.3 on | The check. The engine itself isn't needed |

## Quick start 🚀

In your project folder:

```
npx --allow-git=root github:jackychenlu/bumpdamage
```

npm 12 refuses packages from GitHub without that flag, older versions ignore it. It is not on npm.

To see it find something first, use the examples in this repository:

```
git clone https://github.com/jackychenlu/bumpdamage.git
cd bumpdamage
node bin/bumpdamage.js examples
```

## Use 🎮

It reads the current version from `project.godot` or `ProjectVersion.txt` and compares it with the newest version it knows, Godot 4.8 and Unity 6.7. To go somewhere else:

```
npx --allow-git=root github:jackychenlu/bumpdamage my-game --to 4.6
```

| Option | What it does |
| :-- | :-- |
| `--to 4.6` | The version you want to go to |
| `--from 4.2` | The version to start from, when the one in the project is wrong or missing |
| `--all` | Every place instead of five per change, and also what Unity rewrites by itself |
| `--strict` | Silent changes fail the run too |
| `--json` | Output for other programs |
| `--rules` | List all rules |

The exit code is 0 when nothing breaks, 1 when something breaks, and 2 when something could not be checked.

If a place is fine as it is, put `bumpdamage-ignore` in a comment at the end of the line, or `bumpdamage-ignore-next-line` above it. Add the name of a rule to ignore only that one. Scene and resource files have no comments, so this only works in scripts and shaders.

## How it works 🧭

```mermaid
flowchart LR
    V["Your version<br>project.godot or<br>ProjectVersion.txt"] --> R["Rules between<br>the two versions"]
    T["The version<br>you go to"] --> R
    F["Scripts, scenes, resources,<br>shaders, settings"] --> C["Compare"]
    N["Names of every<br>Godot class"] --> C
    R --> C
    C --> B["Breaks"]
    C --> S["Changes<br>without an error"]
    C --> D["On the way out"]
```

## What it knows 📚

There are 47 rules for Godot 4.0 to 4.8 and 38 for Unity 2020.3 to 6.7 (6000.7). `--rules` lists them.

| | What is read |
| :-- | :-- |
| Godot | GDScript, `.tscn`, `.tres`, shaders, `project.godot`, `.csproj` |
| Unity | C# in `Assets` and `Packages`, `ProjectSettings.asset`, `manifest.json`, Gradle templates |

### Names that Godot takes

Every release of Godot adds classes, properties and functions. When you already use one of those names, your script stops loading, and no upgrade guide lists that. A `class_name Logger` or an autoload called `Logger` breaks in 4.5. Your own `get_gravity()` on a `CharacterBody2D` breaks in 4.3.

bumpdamage carries a table of all 1,108 classes and their members from 4.0 to 4.8 and compares it with what your scripts declare, for the classes they build on. It also reports calls whose number of arguments no longer fits, and members that are gone without a rule of their own.

### Types

It follows types, so a method of yours that is also called `GetInstanceID` is left alone. Code inside `#if UNITY_6000_0_OR_NEWER` is judged for the version you are going to.

Six of the Godot rules are about defaults that changed although the official upgrade guide does not mention it. We found them by comparing the class reference of every release: the sun (4.4), what navigation meshes are baked from (4.4) and how long their edges get (4.2), cellular noise (4.2), `AudioStreamRandomizer` (4.2) and `NavigationObstacle` (4.1). In our test one in eight Godot projects had a sun that would change.

## How often is it wrong? 📊

On 349 projects that it had never seen it reported 1,313 places. We found 5 wrong ones, all from one rule about glow, which is fixed now. For Unity we read every report about something that breaks or silently changes, and a random part of the deprecations. For Godot we read about half of the reports and checked the common ones with a second script.

"Right" means that the changed call or default is really there in that project. It does not mean that we upgraded the project and saw it break. Details and what it misses are in [docs/measurements.md](docs/measurements.md).

## What has not been checked ✅

- **In an engine:** the rules were not run in Godot or Unity. The check for names was: we wrote 240 small scripts that each declare one name from the table, and Godot 4.3 and 4.8 agreed with bumpdamage on all of them. No complete project was upgraded in an engine.
- **Version numbers:** for 85 of the 96 version numbers a script finds the change in the engine's source, between the release before and the release after.
- **Only from the documentation:** the other 11 version numbers come from Unity's guides, because that part of Unity is not public or not visible in its C# code. The rules are `cinemachine-3`, `gradle-templates` (4 versions), `force-with-acceleration`, `urp-after-rendering`, `bundled-system-dlls`, `diagnostics-on`, `ios-minimum`, and the 6.3 step of `urp-render-pass`.
- **On real code:** 26 Godot rules and 13 Unity rules never matched in our 534 test projects. They are only tested on small examples. [They are listed here](docs/measurements.md#rules-that-never-found-anything).
- **On other systems:** it was only run on Linux.

## What it cannot do 🚫

- Apart from names in Godot, it only knows the changes in its rules, and each release has many more. No findings does not mean that the upgrade is safe. Make a backup and read the official guide too.
- It is a snapshot. When you go to a version that is newer than the rules, the output says so.
- C# scripts in Godot projects are not read. Neither are binary `.scn` and `.res` files, and Unity's scenes and prefabs.
- Going from Godot 3 to 4 is not covered. Godot has its own converter for that.
- Unreal is not covered.
- When it cannot tell the type of a variable, it stays silent instead of guessing.

## Questions 🤔

### ❓ It finds nothing. Is the upgrade safe?

Not necessarily. It knows its rules and the names, and each release has many more changes. Make a backup and read the official guide too.

### ❓ It says my version is newer than the rules

The rules are a snapshot. What changed after them is not covered yet.

### ❓ I'm coming from Godot 3

That step isn't covered. Godot has its own converter for it.

## Adding a rule 🛠️

Rules are JSON: which versions, what to look for, what to do, a source, and examples that must and must not match. [docs/rule-format.md](docs/rule-format.md) explains them. Reports of false alarms and missing changes are welcome as issues.

## Similar tools 🧰

- Unity's [Project Auditor](https://docs.unity3d.com/6000.5/Documentation/Manual/project-auditor/obsolete-api.html) lists obsolete calls inside the editor. Its documentation does not mention changes of behavior.
- [UnityUpgradeBridge](https://github.com/rilopatin/UnityUpgradeBridge) runs in the Unity editor and looks for the change from instance IDs to `EntityId`.
- Godot Upgrade Compatibility Auditor on itch.io is a paid tool for Godot 4.
- Godot can convert projects from 3 to 4 by itself.
- [anachrolint](https://github.com/jackychenlu/anachrolint), from the same author, does something related for three.js and Phaser: it finds calls that do not belong to the version you use.

## License 📝

[MIT](LICENSE). The files in `data/` list names of classes and members, generated from the class reference of Godot and the public C# source of Unity. They hold no code and no documentation text. Not affiliated with the Godot Foundation or Unity Technologies.
