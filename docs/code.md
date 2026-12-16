# Coding the robot

How programs get onto the XRP, how they run, and how to keep many robots on the same code.

> **Status:** this page describes the new design. The start file ([#156](https://github.com/lllx125/XRPCode/issues/156)), repo mode ([#157](https://github.com/lllx125/XRPCode/issues/157)), remembered Wi-Fi networks ([#158](https://github.com/lllx125/XRPCode/issues/158)) and the new file tree ([#159](https://github.com/lllx125/XRPCode/issues/159)) are being built.

## Files live on the robot

The **Code** page shows the files stored on the robot. Open a file, edit it, and press **Save** (Ctrl/Cmd+S) to write it back to the robot.

- **Python** files (`.py`) open in a Python editor with completions and type checking.
- **Blockly** files (`.blocks`) open in the block editor. A `.blocks` file is the Python generated from your blocks plus one comment line that stores the block layout, so the robot runs it as ordinary Python. Right-click a `.blocks` file and choose **Convert to Python** to get an editable `.py` copy.
- **Markdown** files (`.md`) open side by side with a rendered preview.
- Files under `/lib/XRPLib`, `/lib/ble`, `/lib/xrpcode`, `/boot.py` and `/main.py` belong to the XRP library and XRPCode. They are read-only.

Manage files from the file tree's right-click menu, like in VS Code: new file or folder, rename, cut, copy, paste, duplicate, drag to move, upload from your computer, download a file or a whole folder, delete.

## Run and the start file

- **Run** (F5) saves every changed file and runs the file you have open. It does not change what the robot does when it turns on.
- **Stop** stops the running program.
- When the robot turns on, it always runs its **start file**: `/start.py`, or `/start.blocks` if there is no `/start.py`. To change what runs at boot, edit the start file (for example, make it import or call another program).
- `/main.py` is a small fixed launcher that runs the start file. XRPCode installs it; you never edit it.

### Robots set up with the official XRPCode

The official XRPCode makes the robot boot the last program you ran, by rewriting `/main.py`. The first time XRPCode connects to such a robot, it keeps that behavior: it writes a `/start.py` that runs the same program, then installs its own `/main.py`. The robot still boots the same program, and XRPCode tells you once what changed. If you later run a program from the official XRPCode again, it takes `/main.py` back, and XRPCode converts it again on the next connect.

## Keeping many robots on the same code (repo mode)

Each robot is in one of two modes:

- **Custom code** (default): the files on the robot are the only copy.
- **Repo**: the robot is linked to a **GitHub repository**. When you connect, XRPCode checks whether the robot has the latest version of the repo's branch (default `main`). If not, press **Sync** to copy the repo's files onto the robot.

Repo mode only copies files; there is no Git on the robot. The robot remembers the repo link, the last synced version and which files came from the repo.

- **Sync** writes new and changed files and removes files that were deleted from the repo. It never touches your other files on the robot. If you changed a repo file on the robot since the last sync, Sync warns you before overwriting it.
- **In the browser** (no app): public repositories only, and Sync only goes from GitHub to the robot. No GitHub sign-in is needed.
- **In the XRPVibe app**: the robot's project folder is a clone of the repo, so you can also push your changes and use private repositories, with your computer's own Git login. XRPCode never stores a GitHub token, on the robot or anywhere else.

To set up a classroom: put the program in a public repo, link each robot once, and after every change connect to each robot and press **Sync**.

## Wi-Fi setup for many robots

When you set up a robot's Wi-Fi, the browser can remember the network (the **Remember this network on this browser** checkbox). The next robot's Wi-Fi setup lists remembered networks at the top, so it takes one click. Remembered networks stay in this browser only; use **Forget** to remove one. Passwords are kept in plain text in the browser, so untick the box on shared computers.
