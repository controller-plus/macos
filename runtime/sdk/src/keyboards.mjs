// Layout data and editing for a drawn keyboard; no DOM or system IME is needed.
const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;
const graphemes = (text) => segmenter
  ? Array.from(segmenter.segment(text), ({ segment }) => segment)
  : Array.from(text);
const chars = (row) => typeof row === "string" ? Array.from(row) : row;
const qwerty = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const qwertz = ["qwertzuiop", "asdfghjkl", "yxcvbnm"];
const accents = {
  a: "àáâäæãåā", c: "çćč", e: "èéêëēėę", i: "ìíîïīį",
  n: "ñń", o: "òóôöœõøō", s: "ßśš", u: "ùúûüū", y: "ýÿ", z: "źżž",
};
const definitions = [];
function add(id, name, nativeName, script, rows, alt = {}, extra = {}) {
  definitions.push({ id, name, nativeName, script, direction: "ltr", rows, alt, ...extra });
}
function latin(id, name, nativeName, rows = qwerty, alt = {}) {
  add(id, name, nativeName, "Latn", rows, { ...accents, ...alt });
}

latin("en", "English", "English");
latin("tr", "Turkish", "Türkçe", ["qwertyuıopğü", "asdfghjklşi", "zxcvbnmöç"], {
  // The dotted uppercase alternate also makes a shift-then-tap locale aware.
  i: "İî", ı: "I", g: "ğ", s: "ş", c: "ç", o: "ö", u: "ü",
});
latin("de", "German", "Deutsch", ["qwertzuiopü", "asdfghjklöä", "yxcvbnmß"]);
latin("fr", "French", "Français", ["azertyuiop", "qsdfghjklm", "wxcvbn"]);
latin("es", "Spanish", "Español", ["qwertyuiop", "asdfghjklñ", "zxcvbnm"]);
latin("pt", "Portuguese", "Português", ["qwertyuiop", "asdfghjklç", "zxcvbnm"]);
latin("it", "Italian", "Italiano");
latin("nl", "Dutch", "Nederlands");
latin("sv", "Swedish", "Svenska", ["qwertyuiopå", "asdfghjklöä", "zxcvbnm"]);
latin("no", "Norwegian", "Norsk", ["qwertyuiopå", "asdfghjkløæ", "zxcvbnm"]);
latin("da", "Danish", "Dansk", ["qwertyuiopå", "asdfghjklæø", "zxcvbnm"]);
latin("fi", "Finnish", "Suomi", ["qwertyuiopå", "asdfghjklöä", "zxcvbnm"]);
latin("pl", "Polish", "Polski", qwerty, {
  a: "ą", c: "ć", e: "ę", l: "ł", n: "ń", o: "ó", s: "ś", z: "żź",
});
latin("cs", "Czech", "Čeština", qwertz, {
  a: "á", c: "č", d: "ď", e: "ěé", i: "í", n: "ň", r: "ř", s: "š", t: "ť", u: "ůú", y: "ý", z: "ž",
});
latin("sk", "Slovak", "Slovenčina", qwertz, {
  a: "áä", c: "č", d: "ď", e: "é", i: "í", l: "ľĺ", n: "ň", o: "óô", r: "ŕ", s: "š", t: "ť", u: "ú", y: "ý", z: "ž",
});
latin("hu", "Hungarian", "Magyar", ["qwertzuiopőú", "asdfghjkléáű", "íyxcvbnmöü"]);
latin("ro", "Romanian", "Română", qwerty, { a: "ăâ", i: "î", s: "ș", t: "ț" });
latin("hr", "Croatian", "Hrvatski", ["qwertzuiopšđ", "asdfghjklčćž", "yxcvbnm"]);
latin("sl", "Slovenian", "Slovenščina", ["qwertzuiopš", "asdfghjklčž", "yxcvbnm"]);
latin("sr-Latn", "Serbian (Latin)", "Srpski", ["qwertzuiopšđ", "asdfghjklčćž", "yxcvbnm"]);
latin("lt", "Lithuanian", "Lietuvių", qwerty, { a: "ą", c: "č", e: "ęė", i: "į", s: "š", u: "ųū", z: "ž" });
latin("lv", "Latvian", "Latviešu", qwerty, { a: "ā", c: "č", e: "ē", g: "ģ", i: "ī", k: "ķ", l: "ļ", n: "ņ", s: "š", u: "ū", z: "ž" });
latin("et", "Estonian", "Eesti", ["qwertyuiopüõ", "asdfghjklöä", "zxcvbnm"]);
latin("is", "Icelandic", "Íslenska", ["qwertyuiopð", "asdfghjklæ", "zxcvbnmöþ"], { a: "á", e: "é", i: "í", o: "óö", u: "ú", y: "ý" });
latin("ga", "Irish", "Gaeilge", qwerty, { a: "á", e: "é", i: "í", o: "ó", u: "ú" });
latin("cy", "Welsh", "Cymraeg", qwerty, { a: "âàáä", e: "êèéë", i: "îìíï", o: "ôòóö", u: "ûùúü", w: "ŵẁẃẅ", y: "ŷỳýÿ" });
latin("mt", "Maltese", "Malti", qwerty, { c: "ċ", g: "ġ", h: "ħ", z: "ż" });
latin("vi", "Vietnamese", "Tiếng Việt", qwerty, {
  a: "àáảãạăằắẳẵặâầấẩẫậ", d: "đ", e: "èéẻẽẹêềếểễệ", i: "ìíỉĩị",
  o: "òóỏõọôồốổỗộơờớởỡợ", u: "ùúủũụưừứửữự", y: "ỳýỷỹỵ",
});
latin("id", "Indonesian", "Bahasa Indonesia");
latin("ms", "Malay", "Bahasa Melayu");
latin("tl", "Filipino", "Filipino", qwerty, { n: "ñ" });
latin("sw", "Swahili", "Kiswahili");
latin("ha", "Hausa", "Hausa", qwerty, { b: "ɓ", d: "ɗ", k: "ƙ", y: "ƴ" });
latin("yo", "Yoruba", "Yorùbá", qwerty, {
  a: "àá", e: ["è", "é", "ẹ", "ẹ\u0300", "ẹ\u0301"], i: "ìí",
  o: ["ò", "ó", "ọ", "ọ\u0300", "ọ\u0301"], u: "ùú", s: "ṣ", n: "ǹń", m: ["m\u0300", "m\u0301"],
});
latin("az", "Azerbaijani", "Azərbaycanca", ["qwertyuiopü", "asdfghjklıə", "zxcvbnmöğşç"], { i: "İ", ı: "I", e: "ə" });
latin("uz-Latn", "Uzbek (Latin)", "Oʻzbekcha", ["qwertyuiop", "asdfghjkl", "zxcvbnmʻ"], { "ʻ": "ʼ" });

// Alternate letter arrangements use the same text, number and punctuation controls.
// These identifiers are sent as data. An older controller can still use its base language.
latin("en-dvorak", "English (Dvorak)", "English · Dvorak", ["pyfgcrl", "aoeuidhtns", "qjkxbmwvz"]);
latin("en-colemak", "English (Colemak)", "English · Colemak", ["qwfpgjluy", "arstdhneio", "zxcvbkm"]);
latin("en-workman", "English (Workman)", "English · Workman", ["qdrwbjfup", "ashtgyneoi", "zxmcvkl"]);
latin("en-qwertz", "English (QWERTZ)", "English · QWERTZ", qwertz);
latin("en-azerty", "English (AZERTY)", "English · AZERTY", ["azertyuiop", "qsdfghjklm", "wxcvbn"]);
latin("tr-x-f", "Turkish (F)", "Türkçe · F", ["fgğıodrnhpqw", "uieaütkmlyşx", "jövcçzsb"], {
  i: "İî", ı: "I", g: "ğ", s: "ş", c: "ç", o: "ö", u: "ü",
});
latin("fr-CA", "French (Canada)", "Français · Canada", ["qwertyuiop", "asdfghjkl", "zxcvbnmé"], { c: "ç", e: "éèêë", a: "àâæ", o: "ôœ", u: "ùûü" });
latin("de-CH", "German (Switzerland)", "Deutsch · Schweiz", ["qwertzuiopü", "asdfghjklöä", "yxcvbnm"], { a:"àáâä", e:"éèêë", c:"ç", u:"üè", o:"öé" });
latin("cs-qwerty", "Czech (QWERTY)", "Čeština · QWERTY", qwerty, { a:"á", c:"č", d:"ď", e:"ěé", i:"í", n:"ň", o:"ó", r:"ř", s:"š", t:"ť", u:"ůú", y:"ý", z:"ž" });
latin("sk-qwerty", "Slovak (QWERTY)", "Slovenčina · QWERTY", qwerty, { a:"áä", c:"č", d:"ď", e:"é", i:"í", l:"ĺľ", n:"ň", o:"óô", r:"ŕ", s:"š", t:"ť", u:"ú", y:"ý", z:"ž" });

latin("af", "Afrikaans", "Afrikaans", qwerty, { a:"áâä", e:"éèêë", i:"íîï", o:"óôö", u:"úûü", n:"ŉ", y:"ý" });
latin("ca", "Catalan", "Català", ["qwertyuiop", "asdfghjklç", "zxcvbnm"], { a:"à", e:"èé", i:"íï", l:"·", o:"òó", u:"úü", c:"ç" });
latin("eu", "Basque", "Euskara", ["qwertyuiop", "asdfghjklñ", "zxcvbnm"]);
latin("gl", "Galician", "Galego", ["qwertyuiop", "asdfghjklñ", "zxcvbnm"], { n:"ñ", c:"ç", u:"úü" });
latin("bs", "Bosnian", "Bosanski", ["qwertzuiopšđ", "asdfghjklčćž", "yxcvbnm"]);
latin("sq", "Albanian", "Shqip", ["qwertyuiop", "asdfghjklë", "zxcvbnmç"]);
latin("eo", "Esperanto", "Esperanto", qwerty, { c:"ĉ", g:"ĝ", h:"ĥ", j:"ĵ", s:"ŝ", u:"ŭ" });
latin("fo", "Faroese", "Føroyskt", ["qwertyuiopð", "asdfghjklæø", "zxcvbnm"], { a:"á", i:"í", o:"óø", u:"ú", y:"ý" });
latin("mi", "Māori", "Te reo Māori", qwerty, { a:"ā", e:"ē", i:"ī", o:"ō", u:"ū" });
latin("ku", "Kurdish (Latin)", "Kurdî", qwerty, { c:"ç", e:"ê", i:"î", s:"ş", u:"û" });
latin("lb", "Luxembourgish", "Lëtzebuergesch", qwertz, { a:"ä", e:"ëéèê", o:"ö", u:"ü" });
latin("gd", "Scottish Gaelic", "Gàidhlig", qwerty, { a:"à", e:"è", i:"ì", o:"ò", u:"ù" });
latin("br", "Breton", "Brezhoneg", ["azertyuiop", "qsdfghjklm", "wxcvbn"], { n:"ñ", u:"ù", e:"êéè", a:"â" });

const russian = ["йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю"];
add("ru", "Russian", "Русский", "Cyrl", russian, { е: "ё" });
add("uk", "Ukrainian", "Українська", "Cyrl", ["йцукенгшщзхї", "фівапролджє", "ячсмитьбюґ"]);
add("be", "Belarusian", "Беларуская", "Cyrl", ["йцукенгшўзх", "фывапролджэ", "ячсмітьбю"], { е: "ё" });
add("bg", "Bulgarian", "Български", "Cyrl", ["уеишщксдзц", "ьяаожгтнвмч", "юйъэфхпрлб"], { и: "ѝ" });
add("sr", "Serbian (Cyrillic)", "Српски", "Cyrl", ["љњертзуиопш", "асдфгхјклчћ", "џцвбнмђж"]);
add("mk", "Macedonian", "Македонски", "Cyrl", ["љњертѕуиопш", "асдфгхјклчќ", "зџцвбнмѓж"]);
add("kk", "Kazakh", "Қазақша", "Cyrl", [...russian, "әіңғүұқөһ"], { е: "ё" });
add("ky", "Kyrgyz", "Кыргызча", "Cyrl", [russian[0], "фывапролджэң", "ячсмитьбюөү"], { е: "ё" });
add("mn", "Mongolian", "Монгол", "Cyrl", ["фцужэнгшүзкъ", "йыбөахролдп", "ячёсмитьвю"]);
add("el", "Greek", "Ελληνικά", "Grek", ["ςερτυθιοπ", "ασδφγηξκλ", "ζχψωβνμ"], { α: "ά", ε: "έ", η: "ή", ι: "ίϊΐ", ο: "ό", υ: "ύϋΰ", ω: "ώ" });

add("he", "Hebrew", "עברית", "Hebr", ["קראטוןםפ", "שדגכעיחלךף", "זסבהנמצתץ"], {}, { direction: "rtl" });
add("ar", "Arabic", "العربية", "Arab", ["ضصثقفغعهخحج", "شسيبلاتنمكط", "ئءؤرىةوزظدذ"], {
  ا: "أإآٱ", د: "ذ", ه: "ة", ي: "ىئ", و: "ؤ",
}, { direction: "rtl" });
add("fa", "Persian", "فارسی", "Arab", ["ضصثقفغعهخحجچ", "شسیبلاتنمکگ", "ظطزرذدپوژ"], {
  ا: "آأإ", ی: "يئ", ک: "ك", ه: ["ۀ", "ه\u0654"], و: "ؤ", ع: "ء",
}, { direction: "rtl" });
add("ur", "Urdu", "اردو", "Arab", ["قوعرتےءیہپ", "اسدفگھجکل", "زشچطبنم"], {
  ا: "آأإ", ت: "ٹث", د: "ڈذ", ر: "ڑ", ن: "ں", ہ: "ۃح", ک: "ك", س: "ص", ز: "ضظ", گ: "غ", چ: "خ", ی: "ئ", و: "ؤ",
}, { direction: "rtl" });
add("hy", "Armenian", "Հայերեն", "Armn", ["խւէրտեըիոպչջ", "ասդֆքհճկլթփ", "զցգվբնմշղծ"], { շ: "ժ", ծ: "ձ", ի: "յ", ր: "ռ", ո: "օ", ե: "և" });
add("ka", "Georgian", "ქართული", "Geor", ["ქწერტყუიოპ", "ასდფგჰჯკლ", "ზხცვბნმ"], { ტ: "თ", რ: "ღ", ს: "შ", ჯ: "ჟ", ზ: "ძ", ც: "ჩ", წ: "ჭ" });

// Indic pages use phonetic consonant groups, then independent vowels. Long
// pressing a vowel inserts its dependent sign. All marks are escaped in source.
const indicScripts = new Map();
const indicSigns = new Map();
function indic(id, name, nativeName, script, rows, vowels, signs, marks, alt = {}) {
  const vowelKeys = chars(vowels);
  const vowelAlt = {};
  const info = indicScripts.get(script) || { consonants: new Set(), vowels: new Set(), signs: new Map() };
  for (const row of rows) for (const letter of chars(row)) info.consonants.add(letter);
  for (const vowel of vowelKeys) info.vowels.add(vowel);
  signs.forEach((sign, index) => {
    if (sign) {
      vowelAlt[vowelKeys[index]] = [sign];
      info.signs.set(sign, "vowel");
    }
  });
  for (const [sign, kind] of marks) info.signs.set(sign, kind);
  indicScripts.set(script, info);
  for (const [sign, kind] of info.signs) indicSigns.set(sign, { info, kind });
  const second = [];
  for (let i = 0; i < vowelKeys.length; i += 8) second.push(vowelKeys.slice(i, i + 8));
  second.push(marks.map(([sign]) => sign));
  add(id, name, nativeName, script, rows, { ...alt, ...vowelAlt }, { second });
}
const devaRows = ["कखगघङचछजझञ", "टठडढणतथदधन", "पफबभमयरलव", "शषसहळ"];
const devaVowels = "अआइईउऊऋॠऌॡएऐओऔऑऍ";
const devaSigns = [null, "\u093e", "\u093f", "\u0940", "\u0941", "\u0942", "\u0943", "\u0944", "\u0962", "\u0963", "\u0947", "\u0948", "\u094b", "\u094c", "\u0949", "\u0945"];
const devaMarks = [["\u0902", "mark"], ["\u0901", "mark"], ["\u0903", "mark"], ["\u094d", "virama"], ["\u093c", "nukta"]];
const devaAlt = { क: ["क\u093c"], ख: ["ख\u093c"], ग: ["ग\u093c"], ज: ["ज\u093c"], ड: ["ड\u093c"], ढ: ["ढ\u093c"], फ: ["फ\u093c"], य: ["य\u093c"] };
indic("hi", "Hindi", "\u0939\u093f\u0928\u094d\u0926\u0940", "Deva", devaRows, devaVowels, devaSigns, devaMarks, devaAlt);
indic("mr", "Marathi", "\u092e\u0930\u093e\u0920\u0940", "Deva", devaRows, devaVowels, devaSigns, devaMarks, devaAlt);
indic("ne", "Nepali", "नेपाली", "Deva", devaRows, devaVowels, devaSigns, devaMarks, devaAlt);
indic("or", "Odia", "ଓଡ଼ିଆ", "Orya", ["କଖଗଘଙଚଛଜଝଞ", "ଟଠଡଢଣତଥଦଧନ", "ପଫବଭମଯରଲଳ", "ଶଷସହୟୱ"], "ଅଆଇଈଉଊଋୠଌୡଏଐଓଔ",
  [null, "\u0b3e", "\u0b3f", "\u0b40", "\u0b41", "\u0b42", "\u0b43", "\u0b44", "\u0b62", "\u0b63", "\u0b47", "\u0b48", "\u0b4b", "\u0b4c"],
  [["\u0b01", "mark"], ["\u0b02", "mark"], ["\u0b03", "mark"], ["\u0b4d", "virama"], ["\u0b3c", "nukta"]], { ଡ: ["ଡ\u0b3c"], ଢ: ["ଢ\u0b3c"] });
indic("bn", "Bengali", "\u09ac\u09be\u0982\u09b2\u09be", "Beng", ["কখগঘঙচছজঝঞ", "টঠডঢণতথদধন", "পফবভমযরলশ", "ষসহড়ঢ়য়"], "অআইঈউঊঋঌএঐওঔ",
  [null, "\u09be", "\u09bf", "\u09c0", "\u09c1", "\u09c2", "\u09c3", "\u09e2", "\u09c7", "\u09c8", "\u09cb", "\u09cc"],
  [["\u0982", "mark"], ["\u0981", "mark"], ["\u0983", "mark"], ["\u09cd", "virama"], ["\u09bc", "nukta"]]);
indic("ta", "Tamil", "\u0ba4\u0bae\u0bbf\u0bb4\u0bcd", "Taml", ["கஙசஞடணதந", "பமயரலவழள", "றனஜஷஸஹ"], "அஆஇஈஉஊஎஏஐஒஓஔ",
  [null, "\u0bbe", "\u0bbf", "\u0bc0", "\u0bc1", "\u0bc2", "\u0bc6", "\u0bc7", "\u0bc8", "\u0bca", "\u0bcb", "\u0bcc"],
  [["\u0bcd", "virama"]], { ஹ: "ஃ" });
indic("te", "Telugu", "\u0c24\u0c46\u0c32\u0c41\u0c17\u0c41", "Telu", ["కఖగఘఙచఛజఝఞ", "టఠడఢణతథదధన", "పఫబభమయరలవ", "శషసహళఱ"], "అఆఇఈఉఊఋౠఌౡఎఏఐఒఓఔ",
  [null, "\u0c3e", "\u0c3f", "\u0c40", "\u0c41", "\u0c42", "\u0c43", "\u0c44", "\u0c62", "\u0c63", "\u0c46", "\u0c47", "\u0c48", "\u0c4a", "\u0c4b", "\u0c4c"],
  [["\u0c02", "mark"], ["\u0c01", "mark"], ["\u0c03", "mark"], ["\u0c4d", "virama"]]);
indic("gu", "Gujarati", "\u0a97\u0ac1\u0a9c\u0ab0\u0abe\u0aa4\u0ac0", "Gujr", ["કખગઘઙચછજઝઞ", "ટઠડઢણતથદધન", "પફબભમયરલવ", "શષસહળ"], "અઆઇઈઉઊઋૠઌૡએઐઓઔઍઑ",
  [null, "\u0abe", "\u0abf", "\u0ac0", "\u0ac1", "\u0ac2", "\u0ac3", "\u0ac4", "\u0ae2", "\u0ae3", "\u0ac7", "\u0ac8", "\u0acb", "\u0acc", "\u0ac5", "\u0ac9"],
  [["\u0a82", "mark"], ["\u0a81", "mark"], ["\u0a83", "mark"], ["\u0acd", "virama"], ["\u0abc", "nukta"]]);
indic("pa", "Punjabi (Gurmukhi)", "\u0a2a\u0a70\u0a1c\u0a3e\u0a2c\u0a40", "Guru", ["ਕਖਗਘਙਚਛਜਝਞ", "ਟਠਡਢਣਤਥਦਧਨ", "ਪਫਬਭਮਯਰਲਵ", "ਸ਼ਸਹਲ਼ੜ"], "ਅਆਇਈਉਊਏਐਓਔ",
  [null, "\u0a3e", "\u0a3f", "\u0a40", "\u0a41", "\u0a42", "\u0a47", "\u0a48", "\u0a4b", "\u0a4c"],
  [["\u0a02", "mark"], ["\u0a70", "mark"], ["\u0a71", "mark"], ["\u0a4d", "virama"], ["\u0a3c", "nukta"]], { ਖ: ["ਖ\u0a3c"], ਗ: ["ਗ\u0a3c"], ਜ: ["ਜ\u0a3c"], ਫ: ["ਫ\u0a3c"] });
indic("kn", "Kannada", "\u0c95\u0ca8\u0ccd\u0ca8\u0ca1", "Knda", ["ಕಖಗಘಙಚಛಜಝಞ", "ಟಠಡಢಣತಥದಧನ", "ಪಫಬಭಮಯರಲವ", "ಶಷಸಹಳ"], "ಅಆಇಈಉಊಋೠಌೡಎಏಐಒಓಔ",
  [null, "\u0cbe", "\u0cbf", "\u0cc0", "\u0cc1", "\u0cc2", "\u0cc3", "\u0cc4", "\u0ce2", "\u0ce3", "\u0cc6", "\u0cc7", "\u0cc8", "\u0cca", "\u0ccb", "\u0ccc"],
  [["\u0c82", "mark"], ["\u0c83", "mark"], ["\u0ccd", "virama"], ["\u0cbc", "nukta"]]);
indic("ml", "Malayalam", "\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02", "Mlym", ["കഖഗഘങചഛജഝഞ", "ടഠഡഢണതഥദധന", "പഫബഭമയരലവ", "ശഷസഹളഴറ"], "അആഇഈഉഊഋൠഌൡഎഏഐഒഓഔ",
  [null, "\u0d3e", "\u0d3f", "\u0d40", "\u0d41", "\u0d42", "\u0d43", "\u0d44", "\u0d62", "\u0d63", "\u0d46", "\u0d47", "\u0d48", "\u0d4a", "\u0d4b", "\u0d4c"],
  [["\u0d02", "mark"], ["\u0d03", "mark"], ["\u0d4d", "virama"]], { ണ: "ൺ", ന: "ൻ", ര: "ർ", ല: "ൽ", ള: "ൾ", ക: "ൿ" });

add("th", "Thai", "ไทย", "Thai", ["ๅภถ\u0e38\u0e36คตจขช", "ๆไำพะ\u0e31\u0e35รนยบล", "ฟหกดเ\u0e49\u0e48าสวง", "ผปแอ\u0e34\u0e37ทมใฝ"], {
  ำ: "ฎ", พ: "ฑ", ะ: "ธ", "\u0e31": ["\u0e4d"], "\u0e35": ["\u0e4a"], ร: "ณ", ย: "ญ", บ: "ฐ",
  ฟ: "ฤ", ห: "ฆ", ก: "ฏ", ด: "โ", เ: "ฌ", "\u0e49": ["\u0e47"], "\u0e48": ["\u0e4b"], ส: "ษ", ว: "ศ", ง: "ซ",
  ผ: "ฉ", อ: "ฮ", "\u0e34": ["\u0e3a"], ท: "ฒ", ม: "ฬ", ฝ: "ฦ", ล: "ฃ", ข: "ฅ", "\u0e38": ["\u0e39"],
});
const koreanShift = { ㅂ: "ㅃ", ㅈ: "ㅉ", ㄷ: "ㄸ", ㄱ: "ㄲ", ㅅ: "ㅆ", ㅐ: "ㅒ", ㅔ: "ㅖ" };
add("ko", "Korean", "한국어", "Hang", ["ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ", "ㅁㄴㅇㄹㅎㅗㅓㅏㅣ", "ㅋㅌㅊㅍㅠㅜㅡ"], koreanShift);

// These two alphabetic pages share the API's letters/symbols page identifiers.
// The page key selects hiragana/katakana; the spacing dakuten key cycles kana.
// Controls occupy the unused sounds, keeping a/i/u/e/o columns intact.
const hiragana = [
  "あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも",
  ["や", control("shift"), "ゆ", control("delete"), "よ"],
  "らりるれろ", ["わ", control("language"), control("page"), control("delete"), "を"], "ん゛ー",
];
const kanaCycles = ["あぁ", "いぃ", "うぅゔ", "えぇ", "おぉ", "かが", "きぎ", "くぐ", "けげ", "こご", "さざ", "しじ", "すず", "せぜ", "そぞ", "ただ", "ちぢ", "つっづ", "てで", "とど", "はばぱ", "ひびぴ", "ふぶぷ", "へべぺ", "ほぼぽ", "やゃ", "ゆゅ", "よょ", "わゎ"];
const katakana = (text) => Array.from(text, (c) => {
  const cp = c.codePointAt(0);
  return cp >= 0x3041 && cp <= 0x3096 ? String.fromCodePoint(cp + 0x60) : c;
}).join("");
const kanaAlt = {};
for (const cycle of kanaCycles) {
  kanaAlt[chars(cycle)[0]] = chars(cycle).slice(1);
  kanaAlt[katakana(chars(cycle)[0])] = chars(katakana(cycle)).slice(1);
}
kanaAlt["゛"] = ["゜"];
add("ja", "Japanese (kana)", "日本語", "Jpan", hiragana, kanaAlt, {
  second: hiragana.map((row) => chars(row).map((key) => typeof key === "string" ? katakana(key) : key)),
});
add("zh", "Chinese (pinyin letters)", "中文（拼音）", "Latn", qwerty, {
  a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔùüǖǘǚǜ", n: "ńňǹ",
}, { needsCandidates: true });

const byId = new Map(definitions.map((layout) => [layout.id.toLowerCase(), layout]));
export const LAYOUTS = Object.freeze(definitions.map(({ id, name, nativeName, script, direction, needsCandidates }) => Object.freeze({
  id, name, nativeName, script, direction, ...(needsCandidates ? { needsCandidates: true } : {}),
})));

/** Resolve a BCP 47 tag to an available layout ID. Unsupported scripts use English. */
export function layoutFor(language) {
  if (typeof language !== "string") return "en";
  const tag = language.trim().replaceAll("_", "-").toLowerCase();
  if (byId.has(tag)) return byId.get(tag).id;
  const parts = tag.split("-");
  let base = parts[0];
  if (!/^[a-z]{2,3}$/.test(base) || parts.slice(1).some((part) => !/^[a-z0-9]{1,8}$/.test(part))) return "en";
  // Stop at an extension singleton: private-use text is not a script subtag.
  const extension = parts.findIndex((part, i) => i > 0 && part.length === 1);
  const core = parts.slice(1, extension < 0 ? parts.length : extension);
  const script = core.find((part) => /^[a-z]{4}$/.test(part));
  base = ({ nb: "no", nn: "no", fil: "tl", iw: "he", in: "id", sh: "sr", mo: "ro", yue: "zh" })[base] || base;
  const region = core.find(part => /^[a-z]{2}$/.test(part));
  if (region) {
    const regional = byId.get(base + "-" + region);
    if (regional && (!script || regional.script.toLowerCase() === script)) return regional.id;
  }
  if (script) {
    const exact = byId.get(`${base}-${script}`);
    if (exact) return exact.id;
    if (base === "sr") return script === "cyrl" ? "sr" : "en";
    if (base === "zh" && ["hans", "hant", "hani", "latn"].includes(script)) return "zh";
    if (base === "ja" && ["jpan", "hira", "kana"].includes(script)) return "ja";
    if (base === "ko" && ["hang", "kore"].includes(script)) return "ko";
    const candidate = byId.get(base);
    return candidate?.script.toLowerCase() === script ? candidate.id : "en";
  }
  if (base === "uz") return "uz-Latn";
  if (parts[0] === "sh") return "sr-Latn";
  return byId.get(base)?.id || "en";
}

function upper(text, turkic = false) {
  if (text === "ß") return "ẞ";
  const mapped = text.toLocaleUpperCase(turkic ? "tr" : "en");
  // Full Unicode case mappings can expand a key (for example an Armenian ligature).
  return graphemes(mapped).length === 1 ? mapped : text;
}
function control(kind, width = 1) {
  return { kind, width };
}
function character(text, layout, shift) {
  const turkic = layout.id === "tr" || layout.id === "tr-x-f" || layout.id === "az";
  const map = (c) => shift ? (layout.id === "ko" ? koreanShift[c] || c : upper(c, turkic)) : c;
  const key = { kind: "char", text: map(text) };
  const alt = [...new Set(chars(layout.alt[text] || []).map(map))].filter((c) => c !== key.text);
  if (alt.length) key.alt = alt;
  return key;
}
function fitRow(row, width, last) {
  const gap = width - row.length;
  if (last && gap >= 2) return [control("shift", gap / 2), ...row, control("delete", gap / 2)];
  return gap > 0 ? [...row, control("delete", gap)] : row;
}

/**
 * Page identifiers stay letters/symbols for every layout. For Indic layouts the
 * second page contains vowels; for Japanese it contains katakana. They remain
 * available in letters mode. In text mode those pages also include symbols.
 * Read state.composing?.shift to redraw a shifted keyboard after applyKey.
 */
export function keyRows(layoutId = "en", { charset = "text", shift = false, page = "letters" } = {}) {
  const layout = byId.get(String(layoutId).toLowerCase()) || byId.get(layoutFor(layoutId).toLowerCase());
  if (charset === "digits") {
    return { id: layout.id, direction: layout.direction, rows: [
      ...["123", "456", "789"].map((row) => chars(row).map((text) => ({ kind: "char", text }))),
      [control("delete"), { kind: "char", text: "0" }, control("enter")],
    ], pages: ["letters"] };
  }
  const textMode = charset !== "letters";
  const pages = textMode || layout.second ? ["letters", "symbols"] : ["letters"];
  const second = page === "symbols" && pages.length > 1;
  const symbols = ["1234567890", "@#%&*+-=/", "\"'!:;?()_", "[]{}\\<>$€£"];
  let source = second ? layout.second || symbols : layout.rows;
  if (second && layout.second && textMode) {
    const columns = Math.max(5, ...source.map((row) => chars(row).length));
    const extra = [];
    for (const row of symbols) for (let i = 0; i < row.length; i += columns) extra.push(chars(row).slice(i, i + columns));
    source = [...source, ...extra];
  }
  const rows = source.map((row) => chars(row).map((key) => typeof key === "string" ? character(key, layout, shift) : { ...key }));
  const width = Math.max(5, ...rows.map((row) => row.length));
  const fitted = rows.map((row, index) => fitRow(row, width, index === rows.length - 1));
  const actions = [control("shift"), control("language")];
  if (pages.length > 1) actions.push(control("page"));
  if (textMode) {
    const punctuation = layout.script === "Arab" ? ["،", layout.id === "ur" ? "۔" : "."] : [",", "."];
    actions.push(...punctuation.map((c) => ({ kind: "char", text: c })), control("space"));
  }
  actions.push(control("delete"), control("enter"));
  // Narrow alphabetic grids still need usable controls, so split the toolbar.
  const actionRows = [];
  while (actions.length) actionRows.push(actions.splice(0, width));
  for (const row of actionRows) {
    const flexible = row.find((key) => key.kind === "space") || row.find((key) => key.kind !== "char");
    flexible.width += width - row.length;
    fitted.push(row);
  }
  return { id: layout.id, direction: layout.direction, rows: fitted, pages };
}

const initials = chars("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ");
const medials = chars("ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ");
const finals = ["", ...chars("ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")];
const medialPairs = { "ㅗㅏ": "ㅘ", "ㅗㅐ": "ㅙ", "ㅗㅣ": "ㅚ", "ㅜㅓ": "ㅝ", "ㅜㅔ": "ㅞ", "ㅜㅣ": "ㅟ", "ㅡㅣ": "ㅢ" };
const finalPairs = { "ㄱㅅ": "ㄳ", "ㄴㅈ": "ㄵ", "ㄴㅎ": "ㄶ", "ㄹㄱ": "ㄺ", "ㄹㅁ": "ㄻ", "ㄹㅂ": "ㄼ", "ㄹㅅ": "ㄽ", "ㄹㅌ": "ㄾ", "ㄹㅍ": "ㄿ", "ㄹㅎ": "ㅀ", "ㅂㅅ": "ㅄ" };
const splitMedial = new Map(Object.entries(medialPairs).map(([pair, combined]) => [combined, chars(pair)]));
const splitFinal = new Map(Object.entries(finalPairs).map(([pair, combined]) => [combined, chars(pair)]));
function jamo(text) {
  if (Array.from(text).length !== 1) return null;
  const cp = text.codePointAt(0);
  if (cp >= 0x1100 && cp < 0x1113) return initials[cp - 0x1100];
  if (cp >= 0x1161 && cp < 0x1176) return medials[cp - 0x1161];
  if (cp >= 0x11a8 && cp < 0x11c3) return finals[cp - 0x11a7];
  return initials.includes(text) || medials.includes(text) || finals.includes(text) ? text : null;
}
function hangulText({ initial = "", medial = "", final = "" } = {}) {
  if (initial && medial) return String.fromCodePoint(0xac00 + (initials.indexOf(initial) * 21 + medials.indexOf(medial)) * 28 + finals.indexOf(final));
  return initial || medial || final;
}

/** Return committed text followed by the active Hangul syllable, if any. */
export function textOf(state) {
  return (state?.text || "") + hangulText(state?.composing?.hangul);
}
function copy(state) {
  const next = { ...state, text: state?.text || "" };
  if (state?.composing) {
    next.composing = { ...state.composing };
    if (state.composing.hangul) next.composing.hangul = { ...state.composing.hangul };
  }
  return next;
}
function tidy(state) {
  if (state.composing && !state.composing.shift) delete state.composing.shift;
  if (state.composing && !Object.keys(state.composing).length) delete state.composing;
  return state;
}
function commit(state) {
  state.text = textOf(state);
  if (state.composing) delete state.composing.hangul;
  return state;
}
function setHangul(state, hangul) {
  state.composing = { ...state.composing, hangul };
}
function typeJamo(state, letter) {
  const h = state.composing?.hangul;
  const vowel = medials.includes(letter);
  if (!h) {
    if (!vowel && !initials.includes(letter)) state.text += letter;
    else setHangul(state, vowel ? { medial: letter } : { initial: letter });
    return;
  }
  if (vowel) {
    if (h.final) {
      const [keep, move] = splitFinal.get(h.final) || ["", h.final];
      h.final = keep;
      commit(state);
      setHangul(state, { initial: move, medial: letter });
    } else if (!h.medial) h.medial = letter;
    else if (medialPairs[h.medial + letter]) h.medial = medialPairs[h.medial + letter];
    else {
      commit(state);
      setHangul(state, { medial: letter });
    }
  } else if (h.initial && h.medial && !h.final && finals.includes(letter)) h.final = letter;
  else if (h.final && finalPairs[h.final + letter]) h.final = finalPairs[h.final + letter];
  else {
    commit(state);
    if (initials.includes(letter)) setHangul(state, { initial: letter });
    else state.text += letter;
  }
}
function erase(state) {
  const h = state.composing?.hangul;
  if (h?.final) h.final = splitFinal.get(h.final)?.[0] || "";
  else if (h?.medial) {
    h.medial = splitMedial.get(h.medial)?.[0] || "";
    if (!h.initial && !h.medial) delete state.composing.hangul;
  } else if (h) delete state.composing.hangul;
  else state.text = graphemes(state.text).slice(0, -1).join("");
}
const kanaGroups = [...kanaCycles, ...kanaCycles.map(katakana)].map(chars);
function modifyKana(text, modifier) {
  const parts = graphemes(text);
  const last = parts.at(-1)?.normalize("NFC");
  const group = kanaGroups.find((cycle) => cycle.includes(last));
  if (!group) return text;
  let replacement;
  if (modifier === "゜") {
    if (!"はひふへほハヒフヘホ".includes(group[0])) return text;
    replacement = last === group[2] ? group[0] : group[2];
  } else replacement = group[(group.indexOf(last) + 1) % group.length];
  parts[parts.length - 1] = replacement;
  return parts.join("");
}
function attachIndic(text, sign, { info, kind }) {
  const points = Array.from(text);
  let baseIndex = points.length - 1;
  while (baseIndex >= 0 && /\p{M}/u.test(points[baseIndex])) baseIndex--;
  const base = points[baseIndex];
  const consonant = info.consonants.has(base);
  if (!consonant && !(kind === "mark" && info.vowels.has(base))) return text;
  let tail = points.slice(baseIndex + 1);
  if (kind === "vowel" || kind === "virama") {
    tail = tail.filter((c) => !["vowel", "virama"].includes(info.signs.get(c)));
    const nukta = tail.filter((c) => info.signs.get(c) === "nukta");
    const other = tail.filter((c) => info.signs.get(c) !== "nukta");
    if (kind === "virama" && other.length) return text;
    tail = [...nukta, sign, ...other];
  } else if (kind === "nukta") tail = [sign, ...tail.filter((c) => info.signs.get(c) !== "nukta")];
  else {
    if (tail.some((c) => info.signs.get(c) === "virama")) return text;
    tail = [...tail.filter((c) => info.signs.get(c) !== "mark"), sign];
  }
  return points.slice(0, baseIndex).join("") + [base, ...tail].join("").normalize("NFC");
}
function append(state, text) {
  const letter = jamo(text);
  if (letter) return typeJamo(state, letter);
  commit(state);
  if (text === "゛" || text === "゜") state.text = modifyKana(state.text, text);
  else if (indicSigns.has(text)) state.text = attachIndic(state.text, text, indicSigns.get(text));
  else if (/^\p{M}/u.test(text)) {
    // Reject orphan marks and cross-script marks. Existing script-common accents
    // are allowed after a letter, including Thai tone/vowel marks.
    const last = Array.from(state.text.replace(/\p{M}+$/u, "")).at(-1) || "";
    const thaiMark = /\p{Script=Thai}/u.test(text);
    if (/\p{L}/u.test(last) && (!thaiMark || /\p{Script=Thai}/u.test(last))) state.text += text;
  } else state.text += text;
}

/**
 * State is serializable: { text, composing?: { shift?: true, hangul?: {
 * initial?: string, medial?: string, final?: string } } }. Enter commits without
 * inserting a newline; page/language also commit, and their UI is caller-owned.
 * Shift lasts until a letter is accepted. Passing keyRows(..., { shift: true })
 * supplies language-specific casing, including long-press alternates.
 */
export function applyKey(state, key, { maxLength = 48 } = {}) {
  const next = copy(state);
  if (!key || typeof key !== "object") return next;
  if (key.kind === "shift") {
    next.composing = { ...next.composing, shift: !next.composing?.shift };
    return tidy(next);
  }
  if (key.kind === "delete") {
    erase(next);
    return tidy(next);
  }
  if (["enter", "page", "language"].includes(key.kind)) {
    commit(next);
    if (next.composing) delete next.composing.shift;
    return tidy(next);
  }
  let text = key.kind === "space" ? " " : key.kind === "char" ? key.text : "";
  if (typeof text !== "string" || !text || (text.isWellFormed && !text.isWellFormed())) return next;
  const isLetter = /\p{L}/u.test(text);
  if (next.composing?.shift && isLetter) text = Object.hasOwn(koreanShift, text) ? koreanShift[text] : upper(text, key.alt?.includes("İ"));
  append(next, text);
  const limit = typeof maxLength === "number" && !Number.isNaN(maxLength) ? Math.max(0, Math.floor(maxLength)) : 48;
  const length = graphemes(textOf(next)).length;
  if (length > limit && length > graphemes(textOf(state)).length) return copy(state);
  if (isLetter && textOf(next) !== textOf(state) && next.composing) delete next.composing.shift;
  return tidy(next);
}
