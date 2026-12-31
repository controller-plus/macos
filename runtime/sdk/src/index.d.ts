export type ControlID = 'face.south'|'face.east'|'face.west'|'face.north'|'shoulder.left'|'shoulder.right'|'trigger.left'|'trigger.right'|'menu.select'|'menu.start'|'stick.left.press'|'stick.right.press'|'dpad.up'|'dpad.down'|'dpad.left'|'dpad.right';
export type AxisID = 'stick.left.x'|'stick.left.y'|'stick.right.x'|'stick.right.y';
/** In Remote mode: device-frame rad/s, user acceleration in g, device-to-world Z-up xyzw quaternion (centered yaw). */
export interface Motion { gyro?: number[]; accel?: number[]; orientation?: number[]; }
export interface Notice { code: string; text: string; level: 'info'|'warning'|'error'; }
export type GameFeedback = 'rumble' | 'sound';
/** A button that an Android phone's volume buttons may press. */
export type VolumeButton = 'face.south'|'face.east'|'face.west'|'face.north'|'shoulder.left'|'shoulder.right'|'trigger.left'|'trigger.right'|'menu.select'|'menu.start';
/** What an Android phone's volume buttons press too: `up` is volume up, `down` is volume down. Either may be left out.
 * Browsers and iPhones ignore it. On a surface the names are the ids of its keys. */
export interface VolumeKeys<Button extends string = VolumeButton> { up?:Button;down?:Button; }
export interface RemoteView { kind:'remote';id?:string;hand?:'left'|'right';buttons:[{id:'face.south';label:string}]|[{id:'face.south';label:string},{id:'face.east';label:string}];stick:boolean;centre?:{prompt:string};autoCentre?:boolean;hold?:'upright'|'point';stickHand?:'same'|'other';aimAt?:[number,number];notice?:Notice;feedback?:GameFeedback[];volumeKeys?:VolumeKeys|null;[key:string]:unknown; }
/** One big button beside a pedal: `boost` is a turbine with a charge ring, `tire` a racing slick, `fire` a red key in a striped ring, `plain` the player's own finish. */
export interface CockpitButton {
  button:'face.south'|'face.east'|'face.west'|'face.north'|'shoulder.left'|'shoulder.right'|'menu.select';
  /** Up to 10 characters, printed large on the button. */
  label:string;look?:'boost'|'tire'|'fire'|'plain';
  /** The charge (0 to 1) from which the button works: its ring is grey below it and lit from there on. */
  needs?:number;
}
/** What your game uses in Wheel and Flight besides the pedals: one or two buttons a side, the main one first. Older controllers ignore it and show `faceLabels`. */
export interface Cockpit {left?:CockpitButton|CockpitButton[];right?:CockpitButton|CockpitButton[];}
export interface PhoneMenuRow {label:string;value?:string;help?:string;}
/** Your game's open menu on the phone: arrows, a green check, a red back arrow and this list with row `at` chosen. */
export interface PhoneMenu {title?:string;rows:Array<string|PhoneMenuRow>;at?:number;}
export interface GamepadView {kind:'gamepad';id?:string;modes?:Array<'gamepad'|'wheel'|'flight'|'remote'>;motion?:'steering'|'flight'|'remote';cockpit?:Cockpit|null;menu?:PhoneMenu|null;instruments?:GamepadInstruments|null;notice?:Notice;feedback?:GameFeedback[];volumeKeys?:VolumeKeys|null;[key:string]:unknown;}
export interface Swing {power:number;speed:number;dir:'forehand'|'backhand'|'overhead'|'underhand';hand:'left'|'right';t:number;}
export interface Flick {power:number;dir:'forward'|'up'|'down';t:number;}
export type RemoteEvent = {event:'swing';payload:Swing}|{event:'flick';payload:Flick}|{event:'remote-center';payload:{t:number}};
export function validateNotice(value:unknown):Notice;
/** A game's name for one player ("P1 RED"): up to 16 printable ASCII characters. Throws ProtocolError otherwise. */
export function validatePlayerLabel(value:unknown):string;
/** A game's color for one player ("#22c7b8"), which lights the edge around that phone's controller. Throws ProtocolError otherwise. */
export function validatePlayerColor(value:unknown):string;
export function validateRemoteView(value:unknown):RemoteView;
export function validateRemoteEvent(event:'swing',payload:unknown):Swing;
export function validateRemoteEvent(event:'flick',payload:unknown):Flick;
export function validateRemoteEvent(event:'remote-center',payload:unknown):{t:number};
export function validateRemoteEvent(event:RemoteEvent['event'],payload:unknown):Swing|Flick|{t:number};
export type Quaternion = [number,number,number,number];
export type Vector3 = [number,number,number];
export interface RemoteSample {t:number;orientation:Quaternion;gyro:Vector3;accel:Vector3;}
export function multiplyQuaternion(a:Quaternion,b:Quaternion):Quaternion;
export function rotateVector(q:Quaternion,v:Vector3):Vector3;
export function browserOrientation(sample:{alpha:number;beta:number;gamma:number}):Quaternion|null;
export function browserMotion(event:{rotationRate?:{alpha:number|null;beta:number|null;gamma:number|null}|null;acceleration?:{x:number|null;y:number|null;z:number|null}|null;accelerationIncludingGravity?:{x:number|null;y:number|null;z:number|null}|null},orientation?:Quaternion|null):{gyro:Vector3;accel:Vector3}|null;
export interface RemoteCentre {centred:boolean;tiltOff:number;headingOff:number;still:boolean;}
export function remoteCentre(pose?:Motion|Quaternion|null,options?:{centred?:boolean}):RemoteCentre;
export class RemoteMotion {
 constructor(options?:{hand?:'left'|'right'});autoCentre:boolean;pointer:[number,number];
 setHand(hand:'left'|'right'):void;reset():void;cancel():void;
 /** After the sensors start again: the next sample is straight ahead, the centred tilt stays. */
 restart():void;
 center(t?:number):{event:'remote-center';payload:{t:number}};
 sample(sample:RemoteSample):{centre:RemoteCentre&{easing:boolean};pointer:[number,number];motion:{orientation:Quaternion;gyro:Vector3;accel:Vector3};events:RemoteEvent[]}|null;
}
export function remotePointer(input?:ControlState|null):[number,number];
/** Radians: yaw right, pitch up, roll about device +Y. Null without a valid quaternion. */
export function remoteAngles(input?:ControlState|null):{yaw:number;pitch:number;roll:number}|null;
/** Aim at the screen like a light gun (docs/remote.md). Angles in radians: yaw right, pitch up, of the back of the phone. */
export interface RemotePointing {yaw:number;pitch:number;}
/** The wall the player faces, one unit away: `yaw` is straight ahead, `right` and `up` the middle of the screen on it, `x` and `y` screen fractions per unit. */
/** `short`: where the shots were closer together than the least screen size (see aimMap's `least`). */
/** `sides`: a map from four corner shots measures each half of the screen on its own (screen widths or heights per unit of the wall, either side of the middle). */
export interface AimMap {yaw:number;x:number;y:number;right:number;up:number;sides?:{left:number;right:number;top:number;bottom:number};short?:{x:boolean;y:boolean};}
/** The line of the phone that points: its back (held upright) or its top edge (held like a TV remote). */
/** A line of the phone that can lead: its top or bottom edge, its back or front, its right or left side. */
export type AimAxis='top'|'bottom'|'back'|'front'|'right'|'left';
export interface SteadyPointing extends RemotePointing {rawYaw:number;rawPitch:number;yawRate:number;pitchRate:number;}
/** The four corner targets of a line-up, clockwise from the top left (the default line-up: the middle, then these). */
export const AIM_CORNERS:readonly [readonly [number,number],readonly [number,number],readonly [number,number],readonly [number,number]];
/** The quicker line-up's two corner targets: the top left and the bottom right. */
export const AIM_TARGETS:readonly [readonly [number,number],readonly [number,number]];
export function remoteAim(input?:ControlState|readonly number[]|null,axis?:AimAxis|readonly [number,number,number]):RemotePointing|null;
export function aimAxis(input?:ControlState|readonly number[]|null):AimAxis|null;
/** The line of the phone that leads, read from the poses of a line-up's three shots (middle, top left, bottom right). */
export function aimBarrel(centre?:ControlState|readonly number[]|null,first?:ControlState|readonly number[]|null,second?:ControlState|readonly number[]|null):AimAxis|null;
export function aimMap(first:RemotePointing|null,second:RemotePointing|null,options?:{targets?:readonly [readonly [number,number],readonly [number,number]];centre?:RemotePointing|null;least?:{width:number;height:number}|null;aspect?:number}):AimMap|null;
/** The list form: the shots at two corners (AIM_TARGETS) or four (AIM_CORNERS, which needs `centre`). */
export function aimMap(shots:ReadonlyArray<RemotePointing|null>,options?:{targets?:ReadonlyArray<readonly [number,number]>;centre?:RemotePointing|null;least?:{width:number;height:number}|null;aspect?:number}):AimMap|null;
export function aimPoint(map:AimMap|null,pointing:RemotePointing|null):[number,number]|null;
export function aimCentre(map:AimMap|null,pointing:RemotePointing|null):AimMap|null;
export function steadyAim(previous:SteadyPointing|RemotePointing|null,pointing:RemotePointing|null,dt:number,options?:{calm?:number;quick?:number;sense?:number}):SteadyPointing|null;
export function remoteSwing(frame:{event:string;payload:unknown}):Swing|null;
export interface RemotePlayer {
 readonly pointer:[number,number];update(input:ControlState,options?:{motion?:boolean;t?:number}):[number,number];
 event(frame:{event:string;payload:unknown}):void;recenter():[number,number];reset():void;
 readSwings():Array<Swing&{fallback:boolean;aim:[number,number]}>;
}
export function createRemotePlayer(options?:{hand?:'left'|'right'}):RemotePlayer;
export {createRemoteHand, updateRemoteHand, centerRemoteHand} from './remote.js';
export type {RemoteHandOptions, RemoteHandState} from './remote.js';
/** Set on window before the browser controller module runs, or use the support meta tag. */
export interface BrowserControllerOptions {supportEmail?:string;}
declare global {interface Window {controllerPlusOptions?:BrowserControllerOptions;}}
export interface ControlState { axes: number[]; buttons: number[]; motion?: Motion; centre?:RemoteCentre; custom?: Record<string,number>; }
export interface PhysicalGamepad { index:number;id:string;connected?:boolean;axes:readonly number[];buttons:ReadonlyArray<{value:number}>; }
export const VERSION:1;
export const SDK_VERSION:'0.44.4';
export type AppPlatform = 'ios' | 'android' | 'web' | 'desktop';
export type Network = 'wifi' | 'cellular' | 'ethernet' | 'other' | 'unknown';
export interface AppInfo {platform:AppPlatform;version:string;}
/** Wire motion semantics. Missing metadata from an older sender means revision 1. */
export const MOTION_REVISION:1;
export function motionRevision(value:unknown):number|null;
export function normalizeMotion(motion:ControlState['motion']|null|undefined,revision?:number|null):ControlState['motion']|null;
export function normalizeMotionInput(input:ControlState,revision?:number|null):ControlState;
export interface ControllerRequirements {controller?:string|Partial<Record<'ios'|'android',string>>;}
export const APP_PLATFORMS:readonly AppPlatform[];
export const NETWORKS:readonly Network[];
export type Feature = 'input-time' | 'surface-patch' | 'motion-state' | 'view-result' | 'connection-info' | 'seat-lifecycle' | 'surface-quick' | 'surface-keyboard-live' | 'surface-icons-2';
export const FEATURES:readonly Feature[];
export type ConnectionRoute = 'local'|'peer'|'turn'|'relay'|'developer'|'unknown';
export const CONNECTION_ROUTES:readonly ConnectionRoute[];
/** Phone-reported round trip. A relay socket measures the relay endpoint, not the game. */
export interface ConnectionReport {route:ConnectionRoute;network:Network;pingMs:number|null;}
export interface PlayerConnection extends ConnectionReport {state:'connected'|'reconnecting';}
export interface PlayerConnectionEvent {playerId:string;connection:PlayerConnection;}
/** Null means an older relay did not supply the host's Unix-millisecond deadline. */
export interface PlayerDisconnect {playerId:string;name:string;reservedUntil:number|null;}
export function validateConnectionReport(value:unknown):ConnectionReport;
export function negotiateFeatures(offered:unknown,supported?:readonly string[]):Feature[];
export interface ClockEstimate {offsetMs:number;jitterMs:number;samples:number;}
export interface InputOptions {at?:number;}
export interface MotionState {tilt:'on'|'off'|'needs-permission'|'denied'|'unavailable';receiving:boolean;}
export type ViewStatus = 'shown' | 'fallback' | 'unsupported';
export interface ViewResult {id:string;status:ViewStatus;}
export function validateInputAt(at:unknown):number;
export function validateMotionState(motion:unknown):MotionState;
export function validateViewId(id:unknown):string;
export function validateViewResult(result:unknown):ViewResult;
export type {SurfacePatch,SurfacePartPatch,SurfaceKeyPatch} from './surface.js';
export function parseVersion(value:unknown):[number,number,number]|null;
export function compareVersions(a:unknown,b:unknown):-1|0|1;
export function updateNeeded(app?:{platform?:string;version?:string}|null,requires?:ControllerRequirements|null):string|null;
export function validateRequires(requires:unknown):ControllerRequirements|null;
/** LCD: up to three printable ASCII lines, each at most 20 characters. Attitude is degrees. Charge fills the ring round a cockpit button, 0 to 1. */
export interface GamepadInstruments {charge?:Partial<Record<CockpitButton['button'],number>>|null;rpm?:number|null;shift?:boolean|null;stall?:boolean|null;lcd?:string[]|null;attitude?:{roll:number;pitch:number}|null;}
/** A patch replaces supplied fields; null deletes a field. */
export type InstrumentPatch = GamepadInstruments;
export function validateInstruments(value:unknown):GamepadInstruments;
export const MAX_FRAME_BYTES:number;
export const CONTROL_INPUT_LIMITS:Readonly<{axisCount:4;buttonCount:16;motionMagnitude:number}>;
export const BUTTONS:readonly ControlID[];
export const AXES:readonly AxisID[];
export const CLASSIC_LABELS:Readonly<Record<'face.south'|'face.east'|'face.west'|'face.north',string>>;
export const STANDARD_LABELS:Readonly<Record<'face.south'|'face.east'|'face.west'|'face.north',string>>;
export function NEUTRAL():ControlState;
export function clamp(value:number,low?:number,high?:number):number;
export function deadzone(value:number,threshold?:number):number;
export function controlValue(state:ControlState,id:string):number;
export function movement(state:ControlState):[number,number];
export function physicalStick(x:number,y:number,threshold:number):[number,number];
export function fromGamepad(gamepad:Pick<PhysicalGamepad,'axes'|'buttons'|'connected'>,threshold?:number):ControlState;
export function quantize(state:ControlState):ControlState;
export class ProtocolError extends Error {code:string;constructor(code:string,message:string);}
export interface Frame {v?:number;type:string;[key:string]:unknown;}
export interface JoinAddress {v:1;origin:string;endpoint:string;room:string;token:string;}
export interface HelloFrame extends Frame {type:'hello';role:'host'|'player'|'spectator';room?:string;token?:string;pairing?:{id:string;secret:string};remember?:{device:string;name?:string;platform?:string};resume?:string;name?:string;app?:AppInfo;motionRevision?:number;network?:Network;capabilities?:string[];features?:string[];wire?:1;peer?:['webrtc'];}
export interface EventFrame extends Frame {event:string;payload:Record<string,unknown>;}
export function parseFrame(raw:string|ArrayBuffer|ArrayBufferView):Frame&{v:1};
export function validateHello(frame:unknown):HelloFrame;
export function validateEvent(frame:unknown):EventFrame;
/** A player's name as every host can read it: one line of at most 24 characters, no half emoji. */
export function playerName(name:unknown):string;
export function applyInput(previous:ControlState|null|undefined,frame:Frame):ControlState;
export function joinURL(origin:string,room:string,token:string,options?:{path?:string;page?:string;name?:string}):string;
export function parseJoinURL(value:string):JoinAddress;
export interface Route {id:string;transport:'websocket'|'webrtc'|'native-udp'|'native-tcp'|`x-${string}`;scope:'developer'|'local'|'peer'|'relay';codec:string;endpoint?:string;priority?:number;timeout?:number;iceServers?:RTCIceServer[];iceTransportPolicy?:RTCIceTransportPolicy;}
export interface ConnectionManifest {v:1;session?:string;game?:{id:string;name:string};routes:Route[];policy:{allowOurRelay:boolean;desktopControl?:boolean};requiredCapabilities?:string[];optionalCapabilities?:string[];controls?:Record<string,unknown>;privateView?:string;}
export function manifest(game:{id:string;name:string;controls:Record<string,unknown>;privateView?:string},origin:string,room:string,options?:{path?:string}):ConnectionManifest;
export interface ConnectionMetrics {state:string;route:string;label:string;transport:string;secure:boolean;peer:string;pairing:string;roundTripMs:number|null;pingLabel:string;}
export interface WebSocketLike {
 readonly bufferedAmount?:number;
 readyState:number;binaryType:string;send(data:string|ArrayBuffer|ArrayBufferView):void;close(code?:number,reason?:string):void;
 addEventListener(type:'open'|'error',listener:()=>void,options?:{once?:boolean}):void;
 addEventListener(type:'message',listener:(event:{data:unknown})=>void,options?:{once?:boolean}):void;
 addEventListener(type:'close',listener:(event:{code:number})=>void,options?:{once?:boolean}):void;
}
/** Bivariant event handlers accept both native and browser event objects. */
export type PeerHandler<Event> = {handle(event:Event):void}['handle'];
export interface PeerDataChannelLike {
 binaryType:string;readyState:string;readonly bufferedAmount:number;
 onopen:PeerHandler<{type:string}>|null;onclose:PeerHandler<{type:string}>|null;onerror:PeerHandler<{type:string}>|null;
 onmessage:PeerHandler<{data:unknown}>|null;
 send(data:string|Uint8Array<ArrayBuffer>):void;close():void;
}
/** The subset of WebRTC that Session uses. Native adapters need not implement media APIs. */
export interface PeerConnectionLike {
 localDescription:{type:string;sdp?:string}|null;connectionState:string;iceConnectionState:string;
 onicecandidate:PeerHandler<{candidate:{candidate:string;sdpMid?:string|null;sdpMLineIndex?:number|null}|null}>|null;
 onconnectionstatechange:PeerHandler<{type:string}>|null;oniceconnectionstatechange:PeerHandler<{type:string}>|null;
 createDataChannel(label:string,options?:RTCDataChannelInit):PeerDataChannelLike;
 createOffer(options?:{iceRestart?:boolean}):Promise<{type:string;sdp?:string}>;
 createAnswer():Promise<{type:string;sdp?:string}>;
 setLocalDescription(description?:{type?:string;sdp?:string}):Promise<void>;
 setRemoteDescription(description:{type:'offer'|'answer';sdp:string}):Promise<void>;
 addIceCandidate(candidate?:{candidate?:string;sdpMid?:string|null;sdpMLineIndex?:number|null}|null):Promise<void>;
 setConfiguration(config?:RTCConfiguration):void;getStats():Promise<unknown>;close():void;
}
export type PeerConnectionConstructor = new(config?:RTCConfiguration)=>PeerConnectionLike;
export interface SessionOptions {endpoint:string;room:string;token:string;role?:'host'|'player'|'spectator';name?:string;capabilities?:string[];resume?:string|null;reconnect?:boolean;pairingMethod?:'qr'|'link'|'code';WebSocketImpl?:new(url:string)=>WebSocketLike;wire?:boolean;peer?:boolean;features?:readonly string[];RTCPeerConnectionImpl?:PeerConnectionConstructor|null;app?:AppInfo|null;pathCheckIntervalMs?:number;
 /** Follow a relay's {type:'relay-moved',origin} answer to a phone's hello (once per attempt)? Default: when controller.plus lists that relay. false never follows. */
 relayMove?:((origin:string)=>boolean|Promise<boolean>)|false|null;}
export interface WelcomeFrame extends Frame {type:'welcome';role:'host'|'player'|'spectator';room:string;playerId?:string;resume?:string;pairingCode?:string;manifest?:ConnectionManifest;tier?:string;wire?:1;status?:1;settings?:1;features?:Feature[];peer?:{ice?:RTCIceServer[]};connection?:{route?:string};}
export interface SessionPlayer {id:string;name:string;connected:boolean;source?:string;app?:AppInfo|null;network?:Network;features?:Feature[];motion?:MotionState;connection?:PlayerConnection;reservedUntil?:number|null;}
export interface StateFrame<T=unknown> extends Frame {type:'state';room:{id:string;name:string;host?:boolean;players:SessionPlayer[]};game:T|null;tier?:string;}
export type FinishId = "classic" | "brick" | "graphite" | "snow" | "sand" | "slate" | "olive" | "cherry" | "tangerine" | "sunflower" | "lagoon" | "cobalt" | "grape-soda" | "flamingo" | "lime-soda" | "mint" | "bubblegum" | "lavender" | "peach" | "super-purple" | "eight-bit" | "cube" | "spice" | "robot-white" | "midnight-six" | "red-visor" | "arcade" | "swirl" | "indigo" | "crystal" | "atomic" | "ice" | "smoke" | "gold" | "chrome" | "woodgrain" | "carbon" | "camo" | "neon" | "afterglow" | "galaxy" | "lava" | "synthwave" | "aurora" | "rainbow" | "split-neon" | "fire" | "jungle";
export interface LookParts {body:string;buttons:string;screen:string;effect:'none'|'sheen'|'neon'|'crystal'|'afterglow'|'indigo'|'galaxy'|'lava'|'synthwave'|'aurora'|'rainbow';}
export interface SavedLook extends LookParts {id:`saved-${1|2|3|4|5|6}`;name:string;}
export interface SettingRow {id:string;title:string;value:string;options:Array<[value:string,title:string]>;help?:string;custom?:'color'|'colors4';looks?:SavedLook[];}
export interface InputPacing {minIntervalMs:number;repeatsMs:number[];refreshMs:number;pingMs:number;settleMs?:number;reliableEdges?:true;}
export const PACING:Readonly<Record<'socket'|'socketPro'|'lan'|'p2p'|'turn'|'turnPro',InputPacing>>;
export interface SessionEvents<TState=unknown,TView=Record<string,unknown>> {
 step:{step:'connecting'|'open'|'joined'|'retry';attempt:number;delayMs?:number};
 connection:ConnectionMetrics;route:ConnectionMetrics;state:StateFrame<TState>;view:Frame&{type:'view';view:TView};welcome:WelcomeFrame;
 approval:{pairingCode?:string};
 error:{code?:string;message:string;[key:string]:unknown};disconnected:{code:number;reason:string};binary:{bytes:Uint8Array;path:'socket'|'peer'};
 'device-input':Frame&{playerId:string;name?:string;input:ControlState;at?:number;time?:number;seq?:number;wire?:1;recovered?:boolean};'device-left':Frame&{playerId:string;reason?:'reserved'|'removed';reservedUntil?:number|null};
 'path-check':{phase:'checking'|'upgraded';route?:string};
 'surface-patch':import('./surface.js').SurfacePatch;
 'view-result':Frame&ViewResult&{playerId:string};
 status:Frame&{playerId:string;motion?:MotionState;network?:Network;connection?:PlayerConnection};
 'player-event':Frame&{playerId:string;event:string;payload:Record<string,unknown>};
 'player-outdated':Frame&{name:string;app?:AppInfo|null;minimum:string;url:string};
 'update-required':Frame&{minimum:string;current:string;platform:AppPlatform;game:unknown;url:string};
 signal:Frame&{playerId:string;link:string;data:unknown};
 feedback:Frame&ValidatedFeedback;settings:Frame&{set?:Record<string,string>;settings?:SettingRow[]};
 'feedback-catalog':Frame&{entries:FeedbackCue[]};message:Frame;
 /** The room lives on another relay this phone trusts; the session now connects there. */
 'relay-moved':{origin:string;endpoint:string;previous:string};
}
export class Session<TState=unknown,TView=Record<string,unknown>> {
 readonly features:Set<Feature>;
 connectionAttempt:number;
 constructor(options:SessionOptions);playerId?:string;pairingCode?:string;resume?:string|null;lastState:ControlState;ready:boolean;metrics:ConnectionMetrics;endpoint:string;room:string;token:string;role:'host'|'player'|'spectator';name:string;capabilities:string[];reconnect:boolean;pairingMethod:'qr'|'link'|'code';route?:string;tier?:string;socket?:WebSocketLike;network:Network|null;app:AppInfo|null;wireEnabled:boolean;peerEnabled:boolean;wire:boolean;inputPath:'socket'|'peer';
 connect():Promise<WelcomeFrame>;
 /** Probe a better direct route without replacing the seat or a working input path. */
 checkPath():boolean;
 on<Event extends keyof SessionEvents<TState,TView>>(event:Event,callback:(value:SessionEvents<TState,TView>[Event])=>void):()=>boolean|undefined;
 on(event:string,callback:(value:Frame)=>void):()=>boolean|undefined;
 emit(event:string,value:unknown):void;
 sendBinary(bytes:ArrayBuffer|ArrayBufferView):boolean;setNetwork(network:Network|null):void;reportSettings(rows:SettingRow[]):void;
 pacingFor(path?:'socket'|'peer',route?:'lan'|'p2p'|'turn'|null):InputPacing;ping():void;updateConnection(change:Partial<ConnectionMetrics>):void;
 send(frame:Frame):boolean;input(state:ControlState,force?:boolean,options?:InputOptions):void;
 /** False leaves the event with the caller for retry. */
 event(name:'swing',payload:Swing):boolean;event(name:'flick',payload:Flick):boolean;event(name:'remote-center',payload:{t:number}):boolean;
 event(name:RemoteEvent['event'],payload:RemoteEvent['payload']):boolean;
 event(name:string,payload?:Record<string,unknown>):boolean;command(name:string,payload?:Record<string,unknown>):boolean;neutralize():void;close():void;
 viewResult(id:string,status:ViewStatus):boolean;reportMotion(motion:MotionState):boolean;
 registerFeedbackCatalog(entries:FeedbackCue[]):boolean;playFeedback(playerId:string,cue:string,options?:{id?:string;volume?:number;pattern?:HapticEvent[]}):boolean;rumble(playerId:string,options:{low:number;high:number;durationMs:number;id?:string}):boolean;stopFeedback(playerId:string,channel?:'all'|'sound'|'vibration'):boolean;
 static fromQR<TState=unknown,TView=Record<string,unknown>>(qr:string,options?:Partial<SessionOptions>):Session<TState,TView>;
}
export interface ActionBinding {kind:'button'|'axis'|'vector2';buttons?:ControlID[];positive?:ControlID[];negative?:ControlID[];digital?:ControlID[];axes?:AxisID[];threshold?:number;deadzone?:number;invert?:boolean;invertX?:boolean;invertY?:boolean;}
export type ActionBindings=Record<string,ActionBinding>;
export type ActionValues=Record<string,boolean|number|[number,number]>;
export const DEFAULT_BINDINGS:Readonly<ActionBindings>;
export function validateBindings(bindings:ActionBindings):ActionBindings;
export function evaluateActions(state:ControlState,bindings?:ActionBindings):ActionValues;
export interface DeviceProfile {deadzone:number;axisMode?:"paired"|"independent";axes:number[];buttons:number[];}
export interface ControllerDevice {id:string;name:string;source:string;input:ControlState;lastSeen:number;connected:boolean;profile:DeviceProfile;}
export class ControllerManager {
 constructor(options?:{bindings?:ActionBindings;timeout?:number;now?:()=>number});devices:Map<string,ControllerDevice>;players:Map<string|number,Set<string>>;bindings:ActionBindings;timeout:number;now:()=>number;
 onChange(callback:(event:Record<string,unknown>)=>void):()=>boolean;
 emit(event:Record<string,unknown>):void;
 connect(id:string,options?:{name?:string;source?:string;player?:string|number|null}):ControllerDevice;
 assign(id:string,player:string|number|null):void;update(id:string,state:ControlState):void;configure(id:string,profile:Partial<DeviceProfile>):void;disconnect(id:string):void;
 state(player:string|number):ControlState;actions(player:string|number):ActionValues;pollGamepads(gamepads?:ReadonlyArray<PhysicalGamepad|null>):void;bindSession(session:Session):()=>void;neutralize():void;
}
export interface Codec {encode(frame:unknown):unknown;decode(data:unknown):unknown;}
export interface TransportOptions {
 signal?:AbortSignal;codec?:Codec;WebSocketImpl?:new(url:string)=>WebSocketLike;RTCPeerConnectionImpl?:typeof RTCPeerConnection;
 signalOffer?:(route:Route,description:RTCSessionDescription|null,options:{signal?:AbortSignal})=>Promise<RTCSessionDescriptionInit>;
 [key:string]:unknown;
}
export interface TransportAdapter<Connection=unknown> {connect(route:Route,options?:TransportOptions):Promise<Connection>;}
export interface WebRTCConnection {peer:RTCPeerConnection;channel:RTCDataChannel;send(data:string|Uint8Array<ArrayBuffer>):void;close():void;}
export interface NormalizedRoute extends Route {priority:number;timeout:number;}
export type NormalizedConnectionManifest=Omit<ConnectionManifest,'routes'>&{routes:NormalizedRoute[]};
export class TransportRegistry {
 adapters:Map<string,TransportAdapter>;codecs:Map<string,Codec>;
 register(name:string,adapter:TransportAdapter):this;registerCodec(name:string,codec:Codec):this;
 connect(manifest:ConnectionManifest,options?:TransportOptions):Promise<{connection:unknown;route:NormalizedRoute;codec:Codec;attempts:Array<{route:string;reason:string}>}>;
}
export function validateConnectionManifest(value:unknown):NormalizedConnectionManifest;
export const websocketTransport:TransportAdapter<WebSocketLike>;
export const webRTCTransport:TransportAdapter<WebRTCConnection>;

export interface HapticEvent {atMs:number;durationMs:number;intensity:number;sharpness?:number;}
export type BuiltinFeedbackID='ui.tap'|'ui.confirm'|'ui.cancel'|'game.jump'|'game.boost'|'game.hit'|'game.explosion'|'game.pickup'|'game.countdown'|'game.ready'|'game.warning'|'game.win'|'game.lose'|'game.heartbeat'|'game.charge'|'game.dial'|'game.unlock';
export interface FeedbackCue {id:string;fallback:BuiltinFeedbackID;pattern?:HapticEvent[];sound?:{url:string;sha256:string;mime:'audio/wav';maxBytes:number};}
export type FeedbackRequest = {mode:'cue';cue:string;id?:string;volume?:number;pattern?:HapticEvent[]} | {mode:'rumble';low:number;high:number;durationMs:number;id?:string} | {mode:'stop';channel?:'all'|'sound'|'vibration';id?:string};
export type ValidatedFeedback = {mode:'cue';cue:string;id?:string;volume:number;pattern?:Required<HapticEvent>[]} | {mode:'rumble';low:number;high:number;durationMs:number;id?:string} | {mode:'stop';channel:'all'|'sound'|'vibration';id?:string};
export type ValidatedFeedbackCue=Omit<FeedbackCue,'pattern'>&{pattern?:Required<HapticEvent>[]};
export const BUILTIN_FEEDBACK:Record<BuiltinFeedbackID,{pattern:HapticEvent[];sound:{file:string;sha256:string;mime:'audio/wav';maxBytes:number};fallback:BuiltinFeedbackID}>;
export const FEEDBACK_LIMITS:Readonly<{entries:32;assetBytes:2097152;cacheBytes:33554432;patternEvents:16;patternMs:2000;rumbleMs:5000}>;
export function validatePattern(pattern:HapticEvent[]):Required<HapticEvent>[];
export function validateFeedback(request:FeedbackRequest):ValidatedFeedback;
export function validateCatalog(entries:FeedbackCue[],endpoint:string):ValidatedFeedbackCue[];
export function inspectFeedbackWav(data:ArrayBuffer|Uint8Array):{channels:number;sampleRate:number;block:number;offset:number;bytes:number;duration:number};
export { trackPlayers, hasVolumeKeys } from "./players.js";
export type { TrackedPlayer, TrackedPlayers, TrackPlayersOptions, TrackableRoom } from "./players.js";
