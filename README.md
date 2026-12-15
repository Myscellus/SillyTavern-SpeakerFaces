# Speaker Faces

A small SillyTavern extension that does one thing: when a reply labels a speaker, it shows that character's portrait next to the line.

```
**Leaf**: "Oh! A new friend!"   →   [portrait] Leaf
                                                "Oh! A new friend!"
```

It has no trackers, no stats, no extra generations, and it doesn't touch your lorebook.

## How it works

- **The cast lives inside the character card** (`data.extensions.speaker_faces`). A cast you import into one card only shows up in that card's chats. Other bots aren't affected, and the cast stays with the card if you export it.
- Portraits are uploaded once to SillyTavern's own image storage (`user/images/SpeakerFaces - <card name>/`). The card stores only their paths.
- It recognises these labels at the start of a line, with case-insensitive, exact name or alias matching:
  - `**Name**: …`
  - `**Name:** …`
  - `Name: …`
  - `=>Name: …` (the Wyvern style; the `=>` is hidden)

  A name in the middle of a sentence is ignored.
- **Optional reminder to the model.** One short line, about 30 tokens, tells the model to label speakers as `**Name**: "..."`. It's sent only in chats whose card has a cast. You can turn it off or edit it in the settings.

## Install

SillyTavern / TauriTavern → **Extensions** → **Install extension**, then paste:

```
https://github.com/Myscellus/SillyTavern-SpeakerFaces
```

## Use

1. Open a chat with the character the cast belongs to.
2. Go to **Extensions → Speaker Faces → Import cast** and pick a file. It accepts:
   - a Speaker Faces export (`"format": "speaker-faces"`);
   - a SillyNPC character export (`"format": "sillynpc-characters"`), which brings in names, plain-text aliases and the portrait picture.
3. That's it. Faces appear on existing and new messages.

Other buttons:
- **Add face**: type a name, then pick an image.
- In the list, each face has a picture button to change its image and a trash button to remove it.
- **Export**: saves the cast with its pictures embedded, so you can share it or move it to another install.

Click a face to enlarge it. The size setting is Small / Medium / Large.

## Group chats

Faces come from every member card's cast. To import, open a one-on-one chat with the card that should own the cast.

## License

MIT
