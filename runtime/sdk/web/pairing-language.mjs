// Localize the browser controller's own pairing UI only. Leave names, protocol values,
// status codes, diagnostics and text sent by the game alone.
const language = globalThis.navigator?.language?.split("-")[0].toLowerCase();
export const spanish = language === "es";
export const pairingText = (english, es) => spanish ? es : english;
/** The scan screen's second line, where controller.plus itself serves this controller: that page shows a
 *  game with a code. A game that serves the controller shows its own code, so nothing is added there. */
export const noCodeText = hostname => /(^|\.)controller\.plus$/i.test(hostname || "")
  ? pairingText("NO CODE? OPEN CONTROLLER.PLUS ON YOUR COMPUTER", "¿SIN CÓDIGO? ABRE CONTROLLER.PLUS EN TU COMPUTADORA") : "";

const labels = new Map([
  ["Practice", "Práctica"], ["PRACTICE", "PRÁCTICA"], ["Small games on this phone", "Minijuegos en este móvil"],
  ["NO COMPUTER HERE?", "¿SIN ORDENADOR?"], ["PRESS PRACTICE", "PULSA PRÁCTICA"], ["Back", "Atrás"], ["BACK", "ATRÁS"],
  ["SCAN QR CODE", "LEE EL CÓDIGO QR"], ["ON YOUR GAME OR COMPUTER", "DEL JUEGO O LA COMPUTADORA"],
  ["Scan QR code", "Leer código QR"], ["SCAN QR", "LEER QR"], ["STOP", "PARAR"],
  ["Stop camera", "Detener cámara"], ["CANCEL", "CANCELAR"], ["Cancel", "Cancelar"],
  ["Enter code", "Ingresar código"], ["Your name", "Tu nombre"], ["Done", "Listo"],
  ["Connection details", "Detalles de conexión"], ["Settings guide", "Guía de ajustes"],
  ["Contact & desktop app", "Contacto y app de escritorio"], ["Report a problem", "Informar de un problema"],
  ["Leave this game and go back to scanning.", "Sal del juego y vuelve al lector de códigos."],
  ["Scan the QR code on your game or computer.", "Lee el código QR del juego o de la computadora."],
  ["Type the six characters under the QR code.", "Escribe los seis caracteres debajo del código QR."],
  ["The name the game sees.", "El nombre que verá el juego."],
  ["Opening connection", "Abriendo conexión"], ["Connected", "Conectado"],
  ["Connection open; asking to join", "Conexión abierta, solicitando acceso"],
  ["Waiting before trying again", "Esperando para reintentar"], ["Connecting", "Conectando"],
  ["Same Wi-Fi", "Misma red Wi-Fi"], ["Game server", "Servidor del juego"], ["Direct", "Conexión directa"],
  ["Nearby server", "Servidor cercano"], ["Pro server", "Servidor Pro"], ["Via server", "Con servidor"],
  ["Direct connection", "Conexión directa"],
]);
const scanLabels = {
  de: new Map([
    ["Practice", "Üben"], ["PRACTICE", "ÜBEN"], ["Small games on this phone", "Minispiele auf diesem Handy"],
    ["NO COMPUTER HERE?", "KEIN COMPUTER DA?"], ["PRESS PRACTICE", "DRÜCK AUF ÜBEN"], ["Back", "Zurück"], ["BACK", "ZURÜCK"],
    ["SCAN QR CODE", "QR SCANNEN"], ["ON YOUR GAME OR COMPUTER", "IM SPIEL ODER AUF DEINEM COMPUTER"],
    ["Scan QR code", "QR-Code scannen"], ["SCAN QR", "QR SCANNEN"], ["Enter code", "Code eingeben"],
  ]),
  fr: new Map([
    ["Practice", "Entraînement"], ["PRACTICE", "ENTRAÎNEMENT"], ["Small games on this phone", "Des mini-jeux sur ce téléphone"],
    ["NO COMPUTER HERE?", "PAS D’ORDINATEUR ?"], ["PRESS PRACTICE", "APPUIE SUR ENTRAÎNEMENT"], ["Back", "Retour"], ["BACK", "RETOUR"],
    ["SCAN QR CODE", "SCAN QR"], ["ON YOUR GAME OR COMPUTER", "DANS TON JEU OU SUR TON ORDINATEUR"],
    ["Scan QR code", "Scanner le code QR"], ["Enter code", "Saisir le code"],
  ]),
  es: labels,
}[language];
export const pairingLabel = key => scanLabels?.get(key) ?? key;

export function attemptText(attempt, step, route) {
  const progress = step ? " · " + pairingLabel(step).toLowerCase() : "";
  return pairingText("Attempt ", "Intento ") + attempt + progress +
    pairingText(" · trying ", " · probando ") + pairingLabel(route).toLowerCase() + ".";
}

const gameStatus = {
  N1: ["El teléfono está sin conexión.", "Revisa el Wi-Fi o los datos móviles e inténtalo de nuevo."],
  N2: ["No se pudo conectar al servidor.", "Revisa la conexión y deja el juego abierto. Vuelve a intentarlo en un minuto."],
  N3: ["Reconectando.", "Deja el juego abierto y revisa el Wi-Fi mientras se reconecta el teléfono."],
  N4: ["La conexión es lenta o inestable.", "Acércate al router o usa Wi-Fi."],
  N6: ["Conectando.", "Mantén el juego o Controller+ abierto en la computadora."],
  G1: ["Esperando el control del juego.", "Mantén el juego abierto. Si no aparece nada, recarga la página."],
  G2: ["El juego no responde.", "Esperando a que vuelva. Pulsa DESCONECTAR para salir."],
  J2: ["El juego o la computadora quitó este teléfono.", "Vuelve a leer el código para entrar."],
  J4: ["El juego o la computadora cerró la sala.", "Vuelve a abrirla y lee el código nuevo."],
  J5: ["La sala está llena.", "Pide que liberen un lugar o vuelve a intentarlo más tarde."],
};
const computerStatus = {
  J5: ["No quedan espacios para controles en esta computadora.", "Quita un teléfono o inténtalo más tarde."],
  N3: ["Reconectando a la computadora.", "Deja Controller+ abierto en la computadora mientras se reconecta el teléfono."],
  N6: ["Conectando a la computadora.", "Deja Controller+ abierto en la computadora."],
  G1: ["Esperando el control de la computadora.", "Deja Controller+ abierto en la computadora."],
  G2: ["La computadora no responde.", "Esperando a que vuelva. Pulsa DESCONECTAR para salir."],
};
export function pairingStatus(code, entry, computer) {
  if (!spanish || !entry) return entry;
  return (computer && computerStatus[code]) || gameStatus[code] || entry;
}
