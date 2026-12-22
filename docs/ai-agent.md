# Using the AI agent

An AI agent can write programs for your robot, run them, read their output and explain what went wrong. It runs on your laptop, inside the **xrpVibe** app, with your own account.

You need the xrpVibe app running on the laptop. Phones and the browser without the app do not have the agent.

## Set up an agent

Open your robot's **Agent** tab. The setup page lists three agents; you need only one.

| Agent | Sign in with |
|---|---|
| **Codex** | Your ChatGPT account, or an OpenAI API key |
| **Claude Code** | An Anthropic API key (Anthropic bills the key's owner) |
| **Antigravity** | Your Google account |

Press **Install** if the agent is not on this computer yet, then follow the steps on its card.

## Chat

- Start a chat in the **Agent** tab and pick the agent and the model for it. Your last choice is used for the next chat.
- On other pages, including these docs, the sparkle button at the top opens the same chat in a sidebar.
- Paste, drop or attach pictures (PNG, JPEG or WebP; up to 4 per message, 5 MB each), for example a photo of your wiring.
- Say what is connected and where: "a servo on Servo 1 opens the claw". The agent cannot see the robot.

## What it can do

- Read, write and upload the robot's files, run and stop programs, and read the console.
- Look up these docs and the wiring of the board.
- Make [control panels](control-panels.md) and [digital twin notes](digital-twin.md).
- Open a page of the robot for you, and look at a picture of it.
- Connect to the robot, switch between USB, Bluetooth and Wi-Fi, set up Wi-Fi and change robot settings.
- Commit and push the robot's project to GitHub in repo mode.

## Approvals

The agent asks before every action that changes the robot or can make it move:

- **Allow**: this one time.
- **Allow for this chat**: do not ask again for this kind of action in this chat.
- **Decline**: the agent is told no. A question without an answer for 10 minutes counts as declined.

Stopping a program never needs approval. Before you allow a program to run, put the robot on the floor, or lift its wheels off the table.

## Scratch files

The agent keeps its temporary files in the `.xrpcode/tmp/` folder of the robot's project folder on your laptop. They are never copied to the robot or to Git.

## Use the robot from another agent app

You can also work in the Codex, Claude Code or Antigravity app or terminal and still let it use your robot.

1. On the agent's setup page, find **Use in the … app or terminal** (for Claude Code: **Use Claude Code with your subscription**) and press the **Add to …** button.
2. Start a new session in that agent. Sessions that were already open do not see the robot.
3. Keep the robot's page open in the browser. Approvals appear there as a banner, and every action that changes the robot asks. With no page open, the action fails after 60 seconds.

## Privacy

- Chats are stored on your laptop only.
- What you type, your pictures and the files the agent reads are sent to the company behind the agent (OpenAI, Anthropic or Google).
- Do not type passwords in a chat. Enter a Wi-Fi password on the robot's **Connection** page instead.
