import { tr } from './locale.mjs';
// Every studio option's explanation lives here. IDs are stable; labels may change.
export const OPTION_HELP = {
 'app-language':'Choose a language for this computer. This does not change the phone keyboard.',
 'settings-version':'Select the version number to copy it when reporting a problem.',
 'copy-email':'Copy the Controller+ support address to paste into your email app.',
 // The phone's own sentences for the same settings.
 'look-body':"The shell's colour and material. Choose Own colour to use a swatch. Mixing parts needs Pro.",
 'look-buttons':'The four face colours, D-pad and sticks. Choose Own colours to set each face colour. Mixing parts needs Pro.',
 'look-screen':"The LCD's glass and ink. The screen keeps its own bezel. Mixing parts needs Pro.",
 'look-effect':'Light and motion on the body, under the controls. None removes the effect. Mixing parts needs Pro.',
 'look-surprise':'Try a random body, buttons, screen and effect. Keeping a mix needs Pro.',
 'look-save':'Name this look and keep it on this phone. You can save up to six.',
 "mix-match":"Choose the body, buttons, screen and effect separately. Mixes need Pro on this phone.",
 "my-looks":"Your saved looks live on this phone. Choose one to use it again.",
 'join':'Check that this phone shows {code} before letting it control this computer. Remove blocks this request and makes a new pairing code.',
 'mode-reconnect':'Reconnect this phone before allowing it to control your computer.',
 'mode-mac':'A gamepad needs the Controller+ app from controller.plus, which Apple has approved to create one. Keys and the mouse work in any copy.',
 'mode-windows':'A gamepad needs the Xbox controller driver. Install driver sets it up; keys and the mouse work without it.',
 'mode-linux':'A gamepad needs this computer to allow Controller+ in its input settings; then reopen Controller+. Keys and the mouse work without it.',
 'mode-app':'Open the Controller+ app on your phone, then scan this computer’s code.',
 'mode-wifi':'Connect the phone app to the same Wi-Fi as this computer, then scan the code shown here.',
 'mode-update':'Update Controller+ on the phone to use this mode.',
 'mode-access':'Allow Controller+ to press keys and move the pointer on this computer.',
 'input-mode':'Gamepad: the computer creates a game controller for this phone, and games see its buttons and sticks. Keys and mouse: each button presses a key or clicks, so it works in any game or app, even ones without controller support. Change what each button does on the picture.',

 'layout':'Choose which sticks and buttons appear on your phone. Follow the game lets each game choose its controls.',
 'part-left':'What sits under your left thumb: a D-pad, a stick, two to nine buttons, or nothing. Each button then sends what its row in the table says.',
 'part-right':'What sits under your right thumb. Left-handed? Put the buttons on the left side and the D-pad here.',
 'part-left-2':'A second part on the left side, lower and further in: a stick or a D-pad under the buttons, a D-pad under a stick, or a stick under a D-pad. A stick that shares its side also clicks (L3).',
 'part-right-2':'A second part on the right side, lower and further in: a stick or a D-pad under the buttons, a D-pad under a stick, or a stick under a D-pad. A stick that shares its side also clicks.',
 'part-shoulders':'The keys on top of the controller: none, L and R, or L and R with L2 and R2.',
 'part-name':'Up to three letters, digits or signs printed on this button. Leave it empty for its usual name.',
 'part-colour':'This button’s colour, from the four button colours of the phone’s finish.',
 'labels':'Choose what is printed on the four face buttons. Follow the game uses What games see; Xbox style puts A at the bottom, Nintendo style puts B there, and Shapes draws the PlayStation shapes on phones that can.',
 'key-repeat':'What a key does for as long as its button or stick stays held. The key stays down in every choice, so a game that reads held keys (walking in most shooters) keeps moving. Repeats are for games, menus and lists that move one step per key press: with a repeat they keep moving, as with a key held on a keyboard. Speeding up starts slowly enough for single steps and gets fast when you keep holding; a stick also repeats faster the further you push it. No repeat presses once. A shortcut with Ctrl, Alt or Cmd is pressed once unless you choose a repeat.',
 'controller-type':'Pick what your game shows on screen: A at the bottom for Xbox, the four shapes for PlayStation, B at the bottom for Nintendo. Keys you have set stay as they are.',
 'triggers':'Place L2 and R2 beside the screen or above the shoulder buttons, or hide them.',
 'remote-hand':'Move the Remote’s buttons and stick to suit the hand holding your phone.',
 'remote-buttons':'Choose how many face buttons appear on the Remote.',
 'remote-stick':'Show or hide the movement stick on the Remote.',
 'finish':'Change the body and button colours on your phone. These finishes are free.',
 'pro-finish':'Try a colour, material or animated finish on the controller picture. Using it on your phone needs Pro on that phone.',
 'effects':'Animate the finish on the controller’s body, below its controls. Turning this on needs Pro on that phone.',
 'pixel-fx':'Show small sparks, stars, hearts or coins on the body when you press a button. This needs Pro on that phone.',
 'button-sound':'Choose the sound your phone makes when you press a button. Sounds marked Pro need Pro on that phone.',
 'sound-pack':'Choose the sound your phone makes when you press a button. Sounds marked Pro need Pro on that phone.',
 'button-haptics':'Choose how strongly your phone vibrates when you press a button.',
 'game-rumble':'Let games vibrate your phone when something happens, such as a hit or a crash.',
 'game-sounds':'Let games play their sound effects through your phone.',
 'controller-color':'Pick your own body colour. This needs Pro on that phone.',
 'controller-colour':'Pick your own body colour. This needs Pro on that phone.',
 'lcd-color':'Pick the background colour of the controller’s small screen. This needs Pro on that phone.',
 'lcd-colour':'Pick the background colour of the controller’s small screen. This needs Pro on that phone.',
 'deadzone':'Choose how far a stick must move from its centre before a game responds. Increase this if a resting stick moves your character.',
 'invert':'Reverse up and down for this stick. Pushing up will send down to the game.',
 'trigger-feel':'Choose how quickly a trigger reaches full strength. Soft responds earlier, Firm later, and Even response follows your press evenly.',
 'movement':'Choose what moving this stick sends: a stick of the gamepad, four keys, the mouse pointer or scrolling, or nothing.',
 'speed':'Adjust how quickly this stick moves the pointer or scrolls.',
 'stick-keys':'Choose the four keys this stick presses, one for each direction. W A S D and the arrow keys are one click; or press your own key for each direction.',
 'stick-mouse':'Move the mouse pointer or scroll with this stick. This needs the phone app on the same Wi-Fi.',
 'stick-tap':'Choose what a short tap on this stick sends, and what two quick taps send. Each opens the same four choices.',
 'record-key':'Click the field, then press the key this control should press on the computer. Hold Ctrl, Alt, Shift or Cmd with it to send both. Clear empties the field.',
 'mouse-click':'Make this control click a mouse button or turn the wheel one step. This needs the phone app on the same Wi-Fi.',
 'sends':'Choose what this control sends when you press it: a gamepad button, a key on the keyboard, the mouse, or nothing. A profile can mix them.',
 'sends-pad':'Click the gamepad button this control should press. Games see it as that button of a game controller.',
 'sends-stick':'Click the gamepad stick this stick should move. Games see it as that stick of a game controller.',
 'pointer-speed':'Adjust how far the pointer moves when you slide on your phone. The computer still applies its usual tracking and scrolling behaviour.',
 'language':'Choose the letters shown on the phone keyboard. Phone language follows the language selected on your phone.',
 'profiles':'Load a saved set of controls onto this phone. Changes to a shared profile also apply to phones using it.',
 'save-profile':'Make a separate copy of these controls that you can name and edit. Extra custom decks need Pro on that phone.',
 'profile-name':'Give this saved set of controls a name you will recognise in the profile list.',
 'reset-profile':'Restore this profile’s original controls from the starter it was made from.',
 'export-profile':'Save this profile as a file so you can keep a backup or share it.',
 'import-profile':'Load controls from a profile file saved by Controller+.',
 'delete-profile':'Remove this saved profile from the computer. Phones using it return to the starter controls.',
 'give-profile':'Load these controls onto another phone, all phones, or phones that join later. Each phone keeps its own Pro features and connection permissions.',
 'game-follow':'While one of these games is in front on this computer, phones with Pro switch to this profile by themselves. When you leave the game, each goes back to its own profile. Use for the game in front now adds the game you were playing before you came here.',
 'game-own':'Switch this phone back to its own profile now. It stays on it until you leave the game; the next time the game is in front, it switches again.',
 'shape':'Choose a gamepad, steering wheel, flight stick or motion remote for your phone.',
 'follow-app':'Show this deck while its matching app is in front, then return to the previous deck when you leave that app.',
 'page-name':'Name this deck page. The name appears above its buttons on your phone.',
 'page-follow':'Choose the apps this page is for. While one of them is in front on your computer, your phone shows this page by itself, and goes back when you leave the app.',
 'page-settings':'Name this page, choose which app it follows, or remove the page.',
 'add-page':'Add another page of buttons to this deck. Extra pages need Pro on that phone.',
 'deck-pages':'Your deck’s pages. The first page is what your phone shows normally. A page with app pictures shows by itself while that app is in front on your computer. Flip pages with the arrows on your phone.',
 'deck-search':'Type a word, such as mute, copy or screenshot, to find a key on every shelf.',
 'deck-style':'Dark keys are rubber with a coloured picture. Glass keys are lit from behind, like a studio deck. Glass needs Pro on that phone.',
 'key-name':'The name printed on this key on your phone. Keep it short: one or two words.',
 'key-colour':'The colour of this key on your phone.',
 'key-icon':'The picture on this key. With no picture, the key shows its name in large letters.',
 'key-gesture':'A key can do one thing when you tap it, another when you hold it, and a third when you tap it twice. Choose which one the keys below set.',
 'key-gesture-clear':'Make holding or double tapping this key do nothing again.',
 'key-done':'Leave this key as it is. Keys you click below are then added to the page as new keys.',
 'key-move':'Move this key one place along the page. You can also drag keys on the picture.',
 'key-text':'What this key types on your computer, into the app you are using.',
 'key-website':'The website this key opens in your computer’s browser.',
 'key-steps':'Turn this key back into a key that does one thing: its first step.',
 'step-wait':'How long to wait before this step, in seconds.',
 'deck-apps-search':'Type part of an app’s name to find it.',
 'pick-front-app':'For an app that is not in the list: click, then switch to the app within three seconds. Controller+ notes which app is in front.',
 'remove-page':'Remove this page and its buttons. The last page cannot be removed.',
 'choose-page':'Show this page of buttons on your phone.',
 'shortcut':'Make a deck button press a keyboard shortcut on your computer. Press the keys together to record it.',
 'open':'Make a deck button open an app, website or file on your computer.',
 'text':'Make a deck button type a saved phrase or emoji into the app you are using.',
 'media':'Make a deck button control playback, sound volume or the microphone on your computer.',
 'more':'Choose OBS, lights, sounds, timers, counters or a sequence of actions. These extras need Pro on that phone.',
 'open-kind':'Choose whether this button opens an app, a website or a file.',
 'installed-app':'Choose an app installed on this computer. Tapping the button will open it.',
 'website':'Enter the website this button should open in your computer’s browser.',
 'file':'Enter the location of the file this button should open on your computer.',
 'button-details':'Change the name, picture and colour of this button on your phone.',
 'button-label':'Write the short name shown on this button on your phone.',
 'button-icon':'Choose the small picture shown on this button on your phone.',
 'button-colour':'Choose the colour of this deck button on your phone.',
 'remove-button':'Remove this button from the deck page.',
 'obs-action':'Choose what this button does in OBS, such as recording or switching scenes. This needs Pro on that phone.',
 'obs-scene':'Enter the scene name exactly as it appears in OBS. This needs Pro on that phone.',
 'obs-input':'Enter the audio input name from OBS that this button will mute. This needs Pro on that phone.',
 'obs-source':'Enter the source name from OBS that this button will show or hide. This needs Pro on that phone.',
 'obs-name':'Name the chapter marker this button adds to an OBS recording. This needs Pro on that phone.',
 'streamerbot-action':'Choose the Streamer.bot action this button runs. This needs Pro on that phone.',
 'light':'Choose the Key Light this button switches on or off. This needs Pro on that phone.',
 'light-address':'Enter the light’s address on your Wi-Fi so Controller+ can find it. This needs Pro on that phone.',
 'add-light':'Find a light at the address above and add it to the list. This needs Pro on that phone.',
 'sound-file':'Choose a sound file for this button to play on the computer. This needs Pro on that phone.',
 'timer-name':'Give the timer a name so other buttons can stop or reset the same timer. This needs Pro on that phone.',
 'counter-name':'Give the counter a name so other buttons can change the same count. This needs Pro on that phone.',
 'timer-action':'Choose whether this button starts, stops or resets the timer. This needs Pro on that phone.',
 'counter-action':'Choose whether this button adds, subtracts or resets the count. This needs Pro on that phone.',
 'seconds':'Choose how many seconds the timer runs for. This needs Pro on that phone.',
 'amount':'Choose how much this button adds to or subtracts from the count. This needs Pro on that phone.',
 'step-delay':'Wait this many milliseconds before running this step; 1,000 milliseconds is one second. Sequences need Pro on that phone.',
 'step-action':'Choose what happens at this step in the sequence. Sequences need Pro on that phone.',
 'step-text':'Enter the text this step types into the app you are using. Sequences need Pro on that phone.',
 'step-website':'Enter the website this step opens on the computer. Sequences need Pro on that phone.',
 'add-step':'Add another action to this button’s sequence. Sequences need Pro on that phone.',
 'remove-step':'Remove this action from the sequence. Sequences need Pro on that phone.',
 'target-page':'Choose the deck page this button will show on your phone.',
 'steam':'Choose whether this button opens your Steam library or Big Picture.',
 'connection':'Connect the app so deck buttons can control it. These actions need Pro on that phone.',
 'address':'Enter the computer address shown in the app’s connection settings. These actions need Pro on that phone.',
 'port':'Enter the connection port shown in the app’s settings. These actions need Pro on that phone.',
 'password':'Enter the connection password from the app’s settings. These actions need Pro on that phone.',
 'ask-new':'Ask you before a new phone can control this computer. Phones you have already approved reconnect automatically.',
 'default-profile':'Choose the profile a newly joined phone starts with. Until you choose, new phones start as Gamepad, or as Arrows and Space where this computer cannot create a gamepad.',
 'updates':'Check for a newer version of Controller+ for this computer.',
 'usage-data':'Sends counts to controller.plus under a random install ID. They say which studio features, phone types and deck buttons are used, how many profiles are made and of which kind, which codes appear, how phones connect, and how well the app runs (how long it ran, whether it slowed down and whether it crashed). Never names, pairing data, keys, typed text or addresses, and never what your buttons do. Nothing is sent before you have seen this switch, and turning it off stops sending at once.',
 'connection-details':'See what this computer and each phone are doing, with a short code for each problem and the latest steps. Quote the code when you ask for help.',
 'report-problem':'Write a report with the details already filled in, then email it to hello@controller.plus or copy it. Nothing is sent by itself.',
 'install-update':'Install the downloaded update and restart Controller+.',
 'mode':'Choose what this phone is: a controller (gamepad buttons, keys and the mouse), a trackpad, a keyboard or a deck of shortcut buttons. Each remembers its own profile.',
 'new-code':'Replace the QR code used by new phones. Already paired phones stay connected.',
 'try-phone':'Open a browser controller to try pairing without another device.',
 'network':'Show a code for a phone using a different network, or return to the Wi-Fi code.',
 'status':'Each phone is a controller, a trackpad, a keyboard or a button deck, and has a saved profile. Choose a phone to change what it does.',
};
export const OPTION_LABELS = {
 'Shape':'shape','What games see':'controller-type','Button letters':'labels','Layout':'layout','Trigger position':'triggers','Trigger feel':'trigger-feel',
 'Dead zone':'deadzone','Stick dead zone':'deadzone','Invert up / down':'invert','Speed':'speed','While held':'key-repeat',
 'Pointer speed':'pointer-speed','Keyboard language':'language',
 'Profile name':'profile-name','Page name':'page-name','Text to type':'text','Open kind':'open-kind','Installed app':'installed-app','Website address':'website','File path':'file','Media action':'media',
 'Button label':'button-label','Button icon':'button-icon','Button colour':'button-colour','More action':'more','OBS action':'obs-action','OBS scene':'obs-scene','OBS input':'obs-input','OBS source':'obs-source','OBS name':'obs-name','Streamer.bot action':'streamerbot-action','Key Light':'light','Light network address':'light-address','Sound file':'sound-file','Saved timer name':'timer-name','Saved counter name':'counter-name','timer action':'timer-action','counter action':'counter-action','Seconds':'seconds','Amount':'amount','Target page':'target-page','Steam action':'steam',
 'Ask before new phones join':'ask-new','New phone profile':'default-profile',
};
export function optionHelpId(node){
 if(node.dataset.helpLinked)return node.dataset.helpLinked;
 if(node.dataset.helpOption)return node.dataset.helpOption;
 if(node.closest('[data-help-option]'))return node.closest('[data-help-option]').dataset.helpOption;
 if(node.dataset.kind)return node.dataset.kind;
 if(node.dataset.give)return 'give-profile';
 if(node.dataset.profile)return 'profiles';
 if(node.matches('[data-copy-email]'))return 'copy-email';
 const ids={'settings-language':'app-language','settings-version':'settings-version','ask-new':'ask-new','default-profile':'default-profile','update-check':'updates','update-install':'install-update','usage-data':'usage-data','details-open':'connection-details','report-open':'report-problem','rotate':'new-code','phone-link':'try-phone','away':'network','backend-help':'status'};
 if(ids[node.id])return ids[node.id];
 const label=node.getAttribute('aria-label')||node.closest('.inspector-field')?.firstElementChild?.textContent?.trim()||node.textContent?.trim()||'';
 if(Object.hasOwn(OPTION_LABELS,label))return OPTION_LABELS[label];
 for(const [original,id] of Object.entries(OPTION_LABELS))if(tr(original)===label)return id;
 if(/^Step \d+ /.test(label))return 'step-'+({'delay':'delay','action':'action','text':'text','website':'website'}[label.split(' ').at(-1)]||'action');
 if(/^Page follow /.test(label))return 'page-follow';
 if(/^(OBS Studio|Streamer.bot) (address|port|password)$/.test(label))return label.split(' ').at(-1);
 if(/^(Left|Right) stick speed$/.test(label))return 'speed';
 if(/^(Left|Right) stick dead zone$/.test(label))return 'deadzone';
 if(node.matches('.follow-toggle'))return 'follow-app';
 if(node.matches('.new-profile'))return 'save-profile';
 if(node.matches('.record-shortcut'))return 'shortcut';
 if(node.matches('.types'))return 'controller-type';
 if(node.matches('.picture-choices'))return node.dataset.choice==='remote-hand'?'remote-hand':node.dataset.choice;
 if(node.matches('.deck-page-tabs button'))return label==='+ Page'?'add-page':'choose-page';
 const names={'Reset to starter':'reset-profile','Save to a file':'export-profile','Load from a file':'import-profile','Delete':'delete-profile','Page settings':'page-settings','Remove page':'remove-page','Label, icon and colour':'button-details','Remove button':'remove-button','Add light':'add-light','Connect':'connection','Connect OBS Studio':'connection','Connect Streamer.bot':'connection','+ Add a step':'add-step','Remove':'remove-step'};
 if(Object.hasOwn(names,label))return names[label];
 for(const [original,id] of Object.entries(names))if(tr(original)===label)return id;
 if(/^Press a shortcut/.test(label))return 'shortcut';
 if(node.matches('.cartridge-load'))return 'profiles';
 return null;
}
