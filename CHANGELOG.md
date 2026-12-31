# Changelog

## 1.23.0 (2026-12-31)

- **Calm while a phone asks to join.** A pulsing light behind the question kept a whole processor busy for as long as it was open. It now uses next to nothing, and the question has a clear yellow edge.
- Windows and Linux now set themselves up with one question at the first start. On the Mac nothing changes there.

## 1.22.6 (2026-12-31)

- **The page answers a click at once.** Going from Controller to Trackpad, Keyboard or Button deck and back could take a second or two on a busy computer. Every picture is now drawn once and kept, so the page follows your click.
- Right after the app opened, Trackpad, Keyboard and Button deck could ask for macOS access for a moment although it was allowed, and a click in that moment did nothing. The page now waits until it knows.

## 1.22.5 (2026-12-31)

- **Keys like real hardware.** On a phone that plays in the browser, DRIFT, BOOST, STEADY and START are now black keys in steel rings, and FIRE is a red one. The flight stick in the app's picture has the same FIRE key.
- **Practice on the phone.** The phone's scan screen in the browser has a PRACTICE key with sixteen small pixel games, four for each kind of controller. The red BACK key closes them, and so does joining a computer.
- **Tilt from the start.** Wheel and flight stick steer by tilting as soon as they open. If the phone's browser has to ask for permission, it does so after your first touch. **Tilt steering** in the phone's menu turns it off.
- The key that leaves the computer shows a power sign. X is now only a button for your games.

## 1.22.4 (2026-12-31)

- **The code to scan is the page while no phone is connected.** It is large, also when the app already knows your phones. As soon as a phone is here, its controller takes the room and the code moves to the side.
- **Every look has its own place.** In the Mac window, look cards could lie on top of each other and names in **Mix and match** were cut off. Each part now shows a picture and its full name.
- **One language on the whole page.** The small screen on the picture, the keys of the Button Deck, the built-in profiles and every hint now follow the language you chose, in all 60 of them. Words stay inside their boxes in each one.
- **Arabic, Hebrew, Persian and Urdu** read from the right in the panels too, and the arrow of a list keeps clear of the words.
- **Sound and feel** uses its full width. Two dials show the dead zone and move with your sticks, the trigger feels are drawn as curves, and the phone's own sounds and vibration stand beside them.
- Short labels keep their words whole, and lists no longer cut the lower part of letters such as g and y.
- **Write to us.** A card in the side bar invites suggestions, bug reports or anything else.
- The app's name keeps clear of the red, yellow and green window buttons.
- Phones that play in the browser get the improvements of Controller+ SDK 0.44.4: a game's menu opens and closes without a stray press, BOOST lights up only when it can fire, and words on large buttons stay readable.

## 1.22.3 (2026-12-30)

- **Larger buttons.** On a phone that plays in the browser, the four buttons of the wheel and the three of the flight stick are a third larger. The picture in the app shows them the same way.
- The name of the chosen mode keeps its distance from the edge while the app waits for something.

## 1.22.2 (2026-12-30)

- The deck's picture is always whole, however many pages you add. The page keys go on a second line when they need one.
- Right after a phone joins, everything about its controller stands beside the picture without scrolling. Until you allow the settings on the phone, the page says that it is waiting for that.
- In every language, a choice shows its full name. A long name takes a second line.

## 1.22.1 (2026-12-30)

- **Allow access** works for a phone that is a gamepad. macOS lists Controller+, the page shows the two steps, and Trackpad, Keyboard and Button deck open as soon as you switch it on. Until now they could stay locked on a Mac that already allowed it.
- When a phone leaves, the page keeps its size and says so above the picture.

## 1.22.0 (2026-12-30)

- **One page per phone.** The picture, what the buttons do, the look, the sound and the feel are on one page. Every choice is a line that says what is chosen. Click it and its pictures open there.
- **Click a button on the picture** and the panel beside it changes that button. **Done** brings the other choices back.
- **Button Deck.** Wider dark keys with one meaning per color: green plays, amber is sound, blue opens apps, red leaves or stops. A key lights up only while it is on. Dark keys are free now. Glass keys need Pro.
- **Nine and six buttons, trackpad and keyboard** have the new keys of the phone apps.
- The code for another phone is small once a phone is connected, so your controller gets the room.
- A question mark appears when you point at a choice.
- In a small window, and in every language, the four modes stay on one line.
- On a new Mac, **Allow access** stands beside the modes that need it, and the page still fits the window.
- The app says what games see: on a Mac that is a PlayStation controller, whatever letters your buttons show.

This version also has the fixes of 1.21.5 to 1.21.11 below, which had no downloads of their own.

## 1.21.11 (2026-12-27)

A held button on the older JSON connection stays down while the phone keeps sending the same input. Repeated packets refresh the timeout without firing a second press. The safety release still applies when packets stop.

## 1.21.10 (2026-12-27)

Pressing Jump after a brief stall while still holding Attack now fires only Jump. The browser host restores the continuing buttons first and preserves the recovery flag from a direct host.

## 1.21.9 (2026-12-27)

The bundled browser host now recognizes a held button when the next input after a brief interruption moves the stick. Games can restore movement without treating the hold as a second press.

## 1.21.8 (2026-12-27)

When you turn off Game sounds, the browser controller stops downloading game sound files. It remembers that choice when you reconnect. Game rumble and button sounds still follow their own settings.

## 1.21.7 (2026-12-27)

When a gamepad disconnects, the browser controller releases its inputs and uses the next connected gamepad. A disconnected pad can no longer keep a button pressed or a stick tilted.

## 1.21.6 (2026-12-27)

The built-in browser controller keeps sending touch input when the browser blocks physical gamepads. A lost gamepad permission releases any buttons the pad held.

## 1.21.5 (2026-12-27)

The built-in controller no longer requests the public relay list when opened directly over HTTPS. Joining a room on another relay still checks that the relay is trusted.

## 1.21.4 (2026-12-24)

The studio keeps what you type and does what you asked:

- Names, websites and text keep every letter, also when you pause while typing. Before, a website typed slowly could be saved scrambled.
- Adding an app or a recorded shortcut to a key with several steps adds one more step. Before, it replaced all of them.
- **Not listed? Switch to it** takes the app you switch to. Before, the countdown ended and nothing was added.
- The question whether your other phones get a change too stays until you answer it. Before, it could disappear, and the studio stopped taking changes.
- A key you drag to the right, or to the last place, lands where you drop it.
- Glass keys can go back to bright ones.
- The lists of apps and Steam games load again after a failed try.

A phone that you remove while it is asleep or out of reach stays removed. Before, it could come back with its old place.

## 1.21.3 (2026-12-24)

- The Motion remote in the app is now the one on your phone: both screens, the four small keys, the thumb pad and your buttons where you find them. Hold a button or move the stick on the phone to see it there.
- With two buttons and no stick, the Remote on phones that play in the browser covered the bright edge of its body. The body is now a little wider there. The buttons keep their size.

## 1.21.2 (2026-12-24)

- In the controller picture, the labels beside the buttons stay in place when the page changes. Before, they jumped for a moment.

## 1.21.1 (2026-12-23)

- A stick set to scroll moves the page the way you push it. Left and right were swapped.
- **Type text** presses Enter at a line break and Tab at a tab. Messages with several lines arrive whole in chat apps and browsers.
- With Hamachi, Radmin VPN or ZeroTier installed, the QR code names your Wi-Fi or Ethernet network. Phones then connect directly, so decks, the trackpad and the keyboard work.
- The code people can type on a phone is back as soon as the Mac wakes.
- The window fills again when macOS closed its page to free memory. Before, it stayed blank until you reopened the app.

## 1.21.0 (2026-12-23)

The computer now shows every look a phone can wear, with new Camo, Metal and Mixes shelves. Pick Blue Camo, Solid Gold, Gunmetal, Cube Camo or 17 other new looks there and the phone changes with it. Before, a phone in one of these looks appeared in gray.

The profiles beside a phone show everyone who uses them, and **Give to** lists a phone as soon as it joins. Before, a phone that joined while another phone's page was open could be missing from both.

In a phone's browser:

- The start screen says SCAN QR CODE and points at the key to press. MENU starts with Scan QR code and Enter code.
- A shape that a game picks for the phone lasts for that game only.
- One finger draws. A palm on the screen adds no lines.
- The stick and buttons you hold stay held when a game changes their names.
- Fast typing keeps every letter, also right after Shift.
- The flight throttle is back where you left it after a lost connection.
- The Remote points straight ahead when you return from another app.
- Light vibrations feel lighter than strong ones.
- On an iPhone, button sounds come back after a call or a locked screen.
- Shiny looks follow the phone's tilt.
- The controller works where the browser blocks site storage.

When an update fails to download, you can try again right away.

In Arabic, Persian, Hebrew and Urdu, the app's name keeps its plus at the end.

## 1.20.2 (2026-12-23)

An update offer that has been waiting for hours is looked up again when you press it, so the download no longer fails after a newer release has replaced it. If a download fails, the next press looks again too.

When the Wi-Fi drops or the computer sleeps, a phone playing in its browser notices within about ten seconds and reconnects. Before, it could look connected while its buttons did nothing. The Remote’s stick is round in iPhone browsers, and its outline is sharp.

If the part of Controller+ that sends keys and buttons to your computer stops, it starts again by itself in a moment and your phones stay connected. Before, you had to quit and reopen the app.

A malformed request from the network, or a game picture that cannot be read, no longer closes the app. Names with letters such as ş or 日 are always saved whole.

On a phone in its browser, MENU › Scan QR code now has a BACK key to the controller. Before, closing the camera left the phone on the scan screen.

## 1.20.1 (2026-12-23)

Your last keyboard choice wins even if you select another layout before the previous one finishes saving.

## 1.20.0 (2026-12-23)

The desktop app follows your system language on first launch. Open the globe beside Settings to choose among 61 language and region options. The phone keyboard has a separate searchable list of 90 layouts. Switching languages keeps the current pairing and saved profiles.

## 1.19.0 (2026-12-23)

Click the connection beside a phone’s name to see the route and ping. If controls go through a server, follow the steps for this computer and retry a direct connection without leaving the game.

## 1.18.1 (2026-12-22)

See the desktop controls, keyboard mapping, button deck and trackpad in the README and reference guide. The QR codes in the screenshots point to downloads.

## 1.18.0 (2026-12-22)

The live controller picture shows stick travel and mapped output. The keyboard profiles hold a steady direction when a thumb rocks near the edge of a diagonal. In the local browser controller, tap a stick near its center for L3 or R3, or tap and press again to hold. Wheel pedals slide up to full and down to zero. Motion loss releases steering. Remote travel now matches Gamepad, and pressing a pedal respects the vibration switch.

## 1.17.2 (2026-12-22)

When a phone opens the controller in a browser, both sticks use the full circle. Smaller pushes give finer control. Repeated short game impacts have a cooldown and vibration can stop immediately.

- 1.17.0: two parts on one side of a controller you build. Under **Left side** and **Right side** there is now a **second part**: a stick or a D-pad under the buttons (nine buttons with a stick, six with a D-pad), a D-pad under a stick, or a stick under a D-pad. The second part sits lower and further in, where a two-stick gamepad has its second stick, and a stick that shares its side also clicks. Choosing another first part keeps what is under it. Stick over D-pad and Stick with four buttons are now made this way (Stick, then D-pad; Four buttons, then Stick) and saved profiles that have them are unchanged. A phone whose app is from before this shows the nearest built-in layout for such a controller, and the page says so at the choice. Needs Controller+ 1.16 on the phone.

- 1.16.1: building your own controller. Choosing a part for one side and then for the other keeps both: the second choice used to start from what was saved when the page was drawn, so it silently undid the first while both tiles looked chosen. Choosing a part makes a phone that kept a layout of its own follow the computer again. When a phone's app cannot draw a built controller, the page says so right above the choices. On the picture, the tags of a six or a nine sit under their own buttons instead of scattering around the block with crossing lines.

- 1.16.0: a key held by a button or a stick now repeats, as a key held on a keyboard does. Before, the key went down once and stayed, so anything that moves one step per key press (many browser games, menus, lists, text) took one step and stopped. The key still stays down the whole time, so games that read held keys (walking in a shooter) are unchanged. Each key and each stick has **While held**: *Repeats, speeding up* (the default: one step for a quick press, then faster the longer you hold, and for a stick the further you push), *Repeats steadily*, or *No repeat* (what it did before). A shortcut with Ctrl, Alt or Cmd is pressed once unless you choose a repeat. On the picture, a stick's four keys now sit on the stick's rim on their own sides instead of crowding around it.

- 1.15.0: What games see has a fourth choice, **No controller**. The computer then shows games no gamepad for that profile, and the phone only presses the keys and uses the mouse you chose; a button with nothing chosen does nothing. For games that take keys but get confused when a controller is also plugged in. Choosing it takes every gamepad button and stick out of the profile and keeps your keys; choosing Xbox, PlayStation or Nintendo again gives the empty controls their gamepad buttons back.

- 1.14.4: a stick that sends keys. Its four keys now show around the stick on the picture (click one to change it), and diagonals work at any reach: past a third of the way out the stick has eight equal zones, four that press one key and four between them that press two at once. Before, a diagonal pressed both keys only near the edge. The quick sets (Arrow keys, W A S D) are under the stick's tag, Keys.

- 1.14.3: the picture of a controller with a stick under the left thumb no longer shows four D-pad tags around the stick. That layout has no D-pad, so keys given to those tags were never sent, and they read as the stick's own directions (a stick sends keys through its own tag: Keys, then Arrow keys, W A S D or your own four). Kit 0.10.1: a shoulder's caption on the phone (K under L) is as large as a face button's.

- 1.14.2: keyboard focus stays where you were after a save, phones survive a computer that stalls for a few seconds, and the browser controller reads controller.plus/j join links.

- A computer that was held up (very busy, suspended or slowed down) no longer drops its phones the moment it runs again. A phone is dropped after five seconds without a word only while the computer runs, so phones that answered meanwhile stay, and a phone that has really gone is dropped five seconds later.

- The keyboard keeps its place when a change is saved. Choosing a gamepad button on the drawn gamepad with Enter used to drop the focus onto the page (a keyboard-only user had to Tab in from the top again), and the editor showed the old setting for a moment. The studio now draws a change once, when this computer has sent both the phones and their profiles, and the drawn gamepad's targets are there when the focus returns.

- 1.14.1: the browser controller from kit 0.10.0 (a cancelled code lookup no longer joins when its late answer arrives).

- 1.14.0: type the code under the QR on a phone (ENTER CODE), the nearest relay from controller.plus's list, the QR code large on click, and a code that turns twelve hours old replaced at once.

- The code under the QR can be typed on a phone (ENTER CODE in the apps and the browser controller): six characters without 0/O, 1/I/L, S or Z (in the pixel font's regular weight), kept at controller.plus with the QR's join link, renewed every 2 minutes, replaced on New code and when a phone is removed, and deleted on quit. A phone that joins by code waits for the same approval as a scanned one. A code is shown only once controller.plus holds it: until then the LCD under the QR (and in the large view) says SCAN THE QR. The code is also replaced when the old one expires after twelve hours.

- Phones on other networks reach this computer through the nearest relay: the list comes from controller.plus, each relay's health check is timed three times, and the fastest that answers takes the room (ties and failures go to the list's default). The choice is kept across restarts while that relay answers; after a failure the relays are timed again, and a relay that is more than 60 ms faster three checks in a row (ten minutes apart) takes the room only while nobody is in it. A relay that takes no room hands the next try to the best of the others. `CONTROLLER_PLUS_RELAY` still names one relay. The QR code already names a relay other than controller.plus; phones accept it when controller.plus lists it.

- The QR code grows on click: clicking it in Add a phone (or Enter or Space on it) shows it over the studio as large as the window allows, sharp at any size, with the room code and the scan line under it. A new code shows in it at once. A click anywhere, Escape or Close shuts it, and a phone joining closes it so its join request or first minute is seen. **Show QR** on a phone's page opens it too. Usage data counts it as phones / qr-enlarge.

- A join code that turns twelve hours old is replaced at once, and the studio shows the new one. Before, nothing replaced it: the studio kept showing a code that refused every phone that scanned it ("Scan the current QR code"). Phones already here and remembered phones are not affected, as with New code.

- 1.13.2: the gamepad's gentle outline from the kit (a slight dip on top, a shallow arch below, a real pad's proportions in a squarer box), and the four fixes from the independent 1.13 review just below.

- A phone whose app cannot draw a built controller yet: its picture in the studio is the built-in layout that phone shows (two sticks, or the D-pad layout when every button fits it), with tags on its sticks and D-pad, instead of the built controller's extra buttons that phone does not have. The part tiles still show the profile's choice, with the line that the phone shows the nearest built-in layout until it is updated.

- A built controller makes a virtual gamepad only when a control the phone draws sends a gamepad button, and asks this Mac for Accessibility only when one presses a key or uses the mouse. Before, the D-pad and sticks a combination does not have kept their gamepad targets and made a gamepad (and sent it frames) although every visible button pressed a key. Those targets are kept: a layout that has the D-pad and sticks uses them again. A phone that cannot draw parts shows the nearest built-in layout, D-pad and sticks included, and keeps all its controls.

- Glass keys stay a Pro look when a deck is shared: a free phone given a deck with glass keys made on a Pro phone shows its keys Bright, and its Deck page shows Bright chosen and says why. The deck keeps its glass keys on Pro phones, also after the free phone edits it.

- Usage data is no longer lost when controller.plus is busy or failing for a moment: a batch the server could not take (408, 429 or 5xx) goes again on the next try, ahead of newer events, as a batch that could not be sent at all already did. Only a batch the server refuses for good is dropped.

- 1.13.1: a stick's Keys listen at once, as a button's Key does. Choosing Keys waits for the Up key, then Down, Left and Right, so pressing the four arrow keys in a row sets them. Before, nothing listened: the arrow keys moved between the tiles and the stick stayed a gamepad stick. A field the editor made listen keeps listening when clicked, and choosing W A S D or Arrow keys stops the listening.

- The gamepad's shape (SDK snapshot): the edges between the grips curve inward only a little, like a real pad's, instead of the deep dip and notch, in the studio's pictures and on phones that use the browser controller. A controller picture in a squarer box keeps a real pad's proportions and sits centred instead of stretching its grips.
- Profiles that switch by game (Pro on the phone): a controller's profile lists the games it is for, picked from this computer's Steam games and apps or as the game in front now. While one is in front, every Pro phone that is a Controller uses that profile and goes back to its own when the game leaves; the phone's screen and the studio say so for a moment, and a profile chosen by hand while the game is in front stays until it leaves. Switching lets go of everything the old profile held, also during a hand-over to a direct connection. Controller+'s own window in front does not end a game. A free phone shows the option with Open Pro on that phone. Links are the `games` section of `profiles-2.json`; 1.12.0's files are untouched and 1.12.0 still starts beside them. Usage data counts links, unlinks and switches by kind only, never a game's name.

- Build your own controller: under Layout, picture tiles choose the left side, the right side and the keys on top (D-pad, stick, stick over D-pad, two, four, six or nine buttons, stick with four buttons, or nothing). The picture shows a choice at once; the profile keeps it and phones are told. Every button is a row of the one table; buttons with no gamepad button of their own are rows of their own, Off until given a key, a mouse button or a gamepad button. A part button can be renamed (three characters) and coloured from the finish.
- The Button deck, redone. Choosing it puts the Everyday deck on the phone: Home's fifteen working keys (play, skip, volume, mute, microphone, screenshot, all windows, search, the browser, music and Finder, the desktop, lock) and a page of its own shortcuts for each app this computer has (Browser, Zoom, Teams, Keynote, PowerPoint, Code, Finder), which shows by itself while that app is in front. Phones draw exactly the keys a page has: no rows of empty slots.
- Keys are picked, not filled in: under the deck's picture, a shelf of every action drawn as the key it makes, on plain shelves with a search. Nothing selected, a click adds the key; a key selected, a click changes it. Shortcuts are recorded by pressing them, apps are picked from the computer's apps, text and websites are typed in place. Tap, hold and double tap, the name, colour and picture are on the selected key's card. Pages are keys above the picture with their apps' icons; + Page makes a page for any app.
- Pro on the phone adds: pages you add, glass keys, streaming keys (OBS, counters, timers) and several steps on one key, each offered where it is clicked.
- Phones that announce `surface-icons-2` get the shortcut icons (search, screenshot, copy, paste and more); other phones get the nearest older icon or the key's name in large letters.
- The deck library moves to `decks-3.json` (version 3), made once from `decks-2.json` or `decks.json`; those are never written again, so 1.12.0 and 1.11.0 find their decks exactly as they left them.
- Usage data from the desktop app: which studio features, phone types, deck buttons, joins and status codes are used, as fixed words under a random install ID, to controller.plus's own events API. Nothing is sent before the studio has shown the Share usage data switch (Settings, and a notice in the rail on the first launch); turning it off stops all sending at once. Self-builds send nothing. The studio page's own install ID, which a fresh window made anew on every launch, is gone.
- Connection details and Report a problem: the status card and each phone's page show the shared short codes; Connection details lists this computer's input and link to controller.plus, each phone's route, app, network and codes, and the latest steps; Report a problem fills an editable report to email to hello@controller.plus or copy. The Mac app opens the email draft in the mail app.
- A phone's page is one scrolling page: its name, what it is, the live picture, Look, the control editor and its settings. The Controls / Look switch is gone; the picture stays in view while the page scrolls; the profiles rail moves under the page in a narrow window.
- Game controller and Keys and mouse are one kind, the Controller. A profile is one table: every control sends a gamepad button, a key (with modifiers), a mouse button or wheel step, or nothing; a stick is a gamepad stick, four keys, the pointer, scrolling or nothing. Starters: Gamepad, Arrows and Space, WASD and mouse, Retro.
- The control editor is a picture: four tiles (Gamepad button, Key, Mouse, Nothing), a drawn gamepad to click, a field that listens for any key. The tag on the picture shows a gamepad glyph, a keycap or a mouse mark.
- The computer's gamepad for a phone exists only while one of its controls sends a gamepad signal. Where no gamepad can be made, gamepad targets are shown as off with the reason and the way out; a phone nobody chose for starts with Arrows and Space instead of a key layout being substituted silently.
- PlayStation shapes are drawn on the picture's buttons and tags, and sent to phones whose Button letters offer them.
- What stops a phone working (macOS access, a gamepad this computer cannot make, a phone waiting to join) and the first-minute invitation sit under the phone's name, seen without scrolling at 1024×700; when a problem first appears the page goes up to it, and the access guide shows all its steps.
- The key field says which key this computer cannot press instead of ignoring it, and a stick's direction field keeps listening when its panel is redrawn.
- The Look row opens on the shelf that holds the phone's finish, also when the phone reports its settings after the page is drawn; a shelf the owner opened stays open while it holds that finish.
- Delete or Backspace pressed on a Look tile or a profile no longer deletes the deck's chosen button; it does so only on the deck's picture or editor.
- A key pressed while the input helper was answering a release no longer stays held down on the computer, and such a press is no longer lost.
- Where no gamepad can be made, the status line says where to choose keys, and the table under the picture never cuts a control's name short.
- Profiles are kept in `profiles-2.json`, made on first start from `presets.json` and `profiles.json`. Those two files are never written, renamed or removed again; returning to 1.12.0 finds them exactly as it left them. An unreadable file is named and kept where it is.
- Studio keeps its deck library in `decks-2.json` (version 2). On first start it copies the library from `decks.json` and leaves that older file unchanged. Returning to 1.11.0 restores the deck library and choices exactly as that version left them. Deck changes made in Studio remain in the new file and are available when returning to Studio.
- Starter decks no longer count toward the limit of 32 own decks. Unreadable deck files stay in place, and Studio names the file that needs recovery.
- Trackpad, Keyboard and Button deck can be given to named phones that are here now. They cannot be defaults for later arrivals. A returning phone keeps a mode previously chosen for that same phone.
- Successive edits save in order. Old key-layout exports import again. Deck pages can be renamed, removed and set to follow an app; page arrows stay navigation keys.
- Phone control requests have an Allow action. Permission instructions no longer shrink the controller or crowd its key labels.
