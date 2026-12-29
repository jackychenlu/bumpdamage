<div align="center">

<h1>bumpdamage 💥</h1>

<p align="center">
  <img src="https://img.shields.io/badge/godot-4.0%20%E5%88%B0%204.8-478cbf?style=for-the-badge" alt="godot: 4.0 到 4.8">
  <img src="https://img.shields.io/badge/unity-2020.3%20%E5%88%B0%206.7-30363d?style=for-the-badge" alt="unity: 2020.3 到 6.7">
  <img src="https://img.shields.io/badge/%E8%A6%8F%E5%89%87-85%20%E6%A2%9D-b3261e?style=for-the-badge" alt="規則: 85 條">
  <img src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge" alt="node: 20+">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-30363d?style=for-the-badge" alt="授權: MIT">
</p>

<h3><a href="README.md">English</a> | 繁體中文</h3>

升級 Godot 或 Unity 專案之前，先看<b>哪些地方會壞</b>，<br>
還有哪些地方不會報錯、但<b>行為會偷偷變掉</b>。

<br>

![檢查一個小 Godot 專案從 4.3 升到 4.8：兩處會壞，四處行為改變，每筆都有檔案、行號和改法](docs/run.png)

</div>

被移除的寫法，編譯器會告訴你。但如果只是某個屬性的預設值改了，場景檔裡又沒寫過這個屬性，那每個場景的太陽反光變成兩倍強，也不會有任何提示。bumpdamage 會讀你的腳本、場景、資源、shader 和專案設定，把這兩種改動都列出來，附上檔案、行號和改法。輸出目前只有英文。

不需要安裝引擎。它只讀你的專案，不會修改或執行，也不會把任何東西傳出你的電腦。

> [!IMPORTANT]
> 這是第一版，還沒有人實際用過。規則是和引擎原始碼核對，再拿公開專案試跑的。只有名稱檢查在 Godot 裡測過，Unity 裡則完全沒測過，詳情見[下面](#還沒驗證的部分-)。

## 功能特色 🎯

- [x] **會壞的地方**：已經移除的呼叫、類別和設定
- [x] **不會報錯、但會變的地方**，例如預設值改了
- [x] **被 Godot 拿去用的名稱**：你的 `class_name Logger` 到 4.5 就載入不了
- [x] **每一筆都有改法**，並附上官方說明或引擎原始碼的連結
- [x] **Godot 47 條規則、Unity 38 條規則**，以及 1,108 個 Godot 類別的名稱表
- [x] **會追蹤型別**，你自己寫的同名方法不會被誤報
- [x] **JSON 輸出和結束代碼**，方便寫進腳本

## 環境需求 📦

| 需要 | 用途 |
| :-- | :-- |
| Node 20 以上 | 全部功能 |
| Godot 4 專案，或 Unity 2020.3 以上的專案 | 檢查的對象，不用安裝引擎 |

## 快速開始 🚀

在你的專案資料夾裡執行：

```
npx --allow-git=root github:jackychenlu/bumpdamage
```

npm 12 沒有這個參數就不會安裝 GitHub 上的套件，舊版 npm 會直接忽略它。目前沒有放上 npm。

想先看它抓到東西的樣子，可以用這個 repo 附的範例：

```
git clone https://github.com/jackychenlu/bumpdamage.git
cd bumpdamage
node bin/bumpdamage.js examples
```

## 使用 🎮

它會從 `project.godot` 或 `ProjectVersion.txt` 讀出你現在的版本，再和它認得的最新版比較，也就是 Godot 4.8 和 Unity 6.7。想升到別的版本就這樣寫：

```
npx --allow-git=root github:jackychenlu/bumpdamage my-game --to 4.6
```

| 選項 | 作用 |
| :-- | :-- |
| `--to 4.6` | 要升到哪一版 |
| `--from 4.2` | 從哪一版開始，專案裡的版本不對或沒寫時使用 |
| `--all` | 列出每一處（平常每種改動只列五處），也列出 Unity 會自動改寫的地方 |
| `--strict` | 行為改變也算失敗 |
| `--json` | 給其他程式讀的輸出 |
| `--rules` | 列出所有規則 |

結束代碼 0 是沒有東西會壞，1 是有東西會壞，2 是有東西沒檢查到。

如果某一處本來就沒問題，在行尾的註解寫 `bumpdamage-ignore`，或在上一行寫 `bumpdamage-ignore-next-line`。後面加上規則名稱，就只略過那一條。場景和資源檔沒有註解，所以只能用在腳本和 shader。

## 運作方式 🧭

```mermaid
flowchart LR
    V["你現在的版本<br>project.godot 或<br>ProjectVersion.txt"] --> R["兩版之間<br>用得到的規則"]
    T["要升到的版本"] --> R
    F["腳本、場景、資源、<br>shader、專案設定"] --> C["比對"]
    N["每一個 Godot<br>類別的名稱"] --> C
    R --> C
    C --> B["會壞"]
    C --> S["不報錯<br>但行為會變"]
    C --> D["即將淘汰"]
```

## 它認得什麼 📚

Godot 4.0 到 4.8 有 47 條規則，Unity 2020.3 到 6.7（6000.7）有 38 條。用 `--rules` 可以全部列出來。

| | 會讀的檔案 |
| :-- | :-- |
| Godot | GDScript、`.tscn`、`.tres`、shader、`project.godot`、`.csproj` |
| Unity | `Assets` 和 `Packages` 裡的 C#、`ProjectSettings.asset`、`manifest.json`、Gradle 範本 |

### 被 Godot 拿去用的名稱

Godot 每一版都會加入新的類別、屬性和函式。如果你剛好早就用了同樣的名稱，升級後腳本就載入不了，而升級指南不會列出這種事。例如 `class_name Logger` 或叫 `Logger` 的 autoload，到 4.5 就壞了；自己在 `CharacterBody2D` 上寫的 `get_gravity()`，到 4.3 就壞了。

bumpdamage 內建一張表，記錄 4.0 到 4.8 全部 1,108 個類別和它們的成員，拿來和你的腳本宣告的名稱比對，而且只比對那支腳本真正繼承的類別。引數數量不再符合的呼叫，還有沒有專屬規則、但已經移除的成員，也會一起回報。

### 型別

它會追蹤型別，所以你自己寫的方法就算也叫 `GetInstanceID`，也不會被誤報。包在 `#if UNITY_6000_0_OR_NEWER` 裡的程式碼，會用你要升到的版本來判斷。

有六條 Godot 規則，講的是預設值改了、官方升級指南卻沒提到的地方。這是我們逐版比對類別參考文件找出來的：太陽的反光（4.4）、導航網格用什麼來烘焙（4.4）和邊長上限（4.2）、cellular 雜訊（4.2）、`AudioStreamRandomizer`（4.2），還有 `NavigationObstacle`（4.1）。在我們的測試裡，每八個 Godot 專案就有一個的太陽會變。

## 多常誤報？ 📊

我們拿 349 個它從沒看過的專案來測，它回報了 1,313 處，其中找到 5 處錯的，都來自同一條講光暈（glow）的規則，已經修好。Unity 的部分，會壞和行為改變的每一筆都看過，即將淘汰的隨機看了一部分。Godot 的部分看了大約一半，常見的幾條另外用第二支程式核對。

這裡的「對」，是指專案裡真的有那個改動過的寫法或預設值，不代表我們真的把專案升級、看著它壞掉。細節和它會漏掉什麼，寫在 [docs/measurements.md](docs/measurements.md)（英文）。

## 還沒驗證的部分 ✅

- **在引擎裡執行**：規則沒有在 Godot 或 Unity 裡跑過。名稱檢查有：我們寫了 240 支小腳本，每支宣告表裡的一個名稱，Godot 4.3 和 4.8 的結果和 bumpdamage 全部一致。沒有拿完整的專案在引擎裡升級過。
- **版本號**：96 個版本號裡有 85 個，是用程式比對改動前後兩版的引擎原始碼，確認改動真的在那一版發生。
- **只對照過文件**：另外 11 個版本號只有 Unity 官方指南可以依據，因為那部分沒有公開，或在 C# 原始碼裡看不到。這些規則是 `cinemachine-3`、`gradle-templates`（4 個版本）、`force-with-acceleration`、`urp-after-rendering`、`bundled-system-dlls`、`diagnostics-on`、`ios-minimum`，還有 `urp-render-pass` 在 6.3 的那一步。
- **在真實程式碼上**：有 26 條 Godot 規則和 13 條 Unity 規則，在 534 個測試專案裡一次都沒出現過，只用我們自己寫的小範例測過。[清單在這裡](docs/measurements.md#rules-that-never-found-anything)（英文）。
- **其他作業系統**：只在 Linux 上跑過。

## 做不到的事 🚫

- 除了 Godot 的名稱，它只認得規則裡有的改動，而每一版實際改的東西多很多。沒有回報，不代表升級一定安全。升級前還是要備份，也看一下官方指南。
- 規則停在它寫好的那一天。你要升的版本比規則新時，輸出會提醒你。
- 不讀 Godot 專案裡的 C# 腳本，也不讀二進位的 `.scn` 和 `.res`，還有 Unity 的場景和 prefab。
- 不支援從 Godot 3 升到 4，Godot 自己有轉換工具。
- 不支援 Unreal。
- 看不出變數是什麼型別時，它會略過，不會用猜的。

## 常見問題 🤔

### ❓ 它什麼都沒找到，可以放心升級嗎？

不一定。它只認得規則和名稱，每一版實際改的東西多很多。升級前還是要備份，也看一下官方指南。

### ❓ 它說我的版本比規則新

規則停在寫好的那一天，之後的改動還沒有收進來。

### ❓ 我要從 Godot 3 升上來

這一段不支援，Godot 自己有轉換工具。

## 新增規則 🛠️

規則是 JSON：哪一版改的、要找什麼、怎麼改、出處，還有該抓到和不該抓到的範例。寫法在 [docs/rule-format.md](docs/rule-format.md)（英文）。發現誤報或漏掉的改動，歡迎開 issue。

## 類似的工具 🧰

- Unity 的 [Project Auditor](https://docs.unity3d.com/6000.5/Documentation/Manual/project-auditor/obsolete-api.html) 會在編輯器裡列出過時的 API，文件沒有提到行為改變。
- [UnityUpgradeBridge](https://github.com/rilopatin/UnityUpgradeBridge) 在 Unity 編輯器裡執行，檢查 instance ID 改成 `EntityId` 的部分。
- itch.io 上的 Godot Upgrade Compatibility Auditor 是付費工具，支援 Godot 4。
- Godot 自己可以把專案從 3 轉到 4。
- 同一位作者的 [anachrolint](https://github.com/jackychenlu/anachrolint) 對 three.js 和 Phaser 做相關的事：找出不屬於你那一版的寫法。

## 授權 📝

[MIT](LICENSE)。`data/` 裡只有類別和成員的名稱，由 Godot 的類別參考文件和 Unity 公開的 C# 原始碼產生，不含程式碼或文件內文。和 Godot Foundation、Unity Technologies 沒有關係。
