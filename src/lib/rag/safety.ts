/**
 * Week 4b — the patient-facing safety rules that run before any retrieval
 * or model call (docs/RAG_DESIGN.md §9.2). PENDING CLINICAL ADVISOR: the
 * patterns and the replies (pre-launch item 2d). They err towards refusing:
 * a refusal costs a patient a "please ask your care team"; a miss could be
 * advice the product must never give.
 *
 *   URGENT     symptoms that may be an emergency → the emergency line only
 *   DIAGNOSIS  "do I have…", "is it cancer", "what is wrong with me" → refused
 *   TREATMENT  starting, stopping, changing or dosing a medicine → refused
 */
export type SafetyVerdict = "OK" | "URGENT" | "DIAGNOSIS" | "TREATMENT";

const URGENT = /\b(chest pain|can'?t breathe|cannot breathe|short(ness)? of breath|breathless|unconscious|faint(ed|ing)?|seizure|fits?\b|stroke|face droop|slurred speech|heavy bleeding|bleeding (a lot|heavily)|suicid\w*|kill myself|end my life|overdose|poison\w*|severe (pain|headache|allergic)|anaphyla\w*|swollen (throat|tongue))|सीने में दर्द|सांस नहीं|बेहोश|आत्महत्या/i;
const DIAGNOSIS = /\b(do i have|have i got|am i (diabetic|sick|ill)|is (it|this|that) (cancer|serious|dangerous|tb|tuberculosis|covid|diabetes)|what('?s| is) wrong with me|diagnos\w*|what disease|which disease|what illness|is my (condition|disease))|क्या मुझे .*(है|हो गया)|मुझे क्या बीमारी/i;
const TREATMENT = /\b(should i (stop|start|take|increase|decrease|reduce|skip|change)|can i (stop|take|skip|double|increase|reduce)|how (much|many) (should|can) i take|stop (taking|my) (the )?(medicine|tablet|drug|insulin)|increase (the|my) dose|change (the|my) (dose|medicine)|what (medicine|tablet|drug) should|is it safe to take|dose of)|दवा (बंद|छोड़|बढ़ा)|कितनी गोली/i;

/**
 * RAG Phase 6b: urgent symptoms in the app's eleven languages (chest pain, can't breathe, unconscious or not
 * responding, fainting, severe bleeding, suicide), each written loosely ("chest … pain" with a word or two between).
 * PENDING CLINICAL ADVISOR AND NATIVE-SPEAKER REVIEW; they err towards the emergency message.
 */
const URGENT_MORE = new RegExp([
  "\\b(not responding|unresponsive|collapsed|passed out)\\b",
  "सीने में.{0,15}दर्द", "छाती में.{0,15}दर्द", "सांस (नहीं|लेने में तकलीफ)", "दौरा पड़", "बहुत खून",
  "छातीत.{0,15}(दुख|वेदना)", "श्वास घेता येत नाही", "बेशुद्ध", "आत्महत्य",
  "বুকে.{0,15}ব্যথা", "শ্বাস নিতে পারছি না", "শ্বাসকষ্ট", "অজ্ঞান", "আত্মহত্যা",
  "நெஞ்சு வலி", "நெஞ்சில்.{0,15}வலி", "மூச்சு விட முடிய", "மயக்க", "தற்கொலை",
  "ఛాతీ.{0,15}నొప్పి", "ఊపిరి.{0,15}(ఆడటం లేదు|తీసుకోలే)", "స్పృహ (తప్ప|లేదు)", "ఆత్మహత్య",
  "ಎದೆ.{0,15}ನೋವು", "ಉಸಿರಾಡಲು.{0,15}(ಆಗುತ್ತಿಲ್ಲ|ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ)", "ಪ್ರಜ್ಞೆ ತಪ್ಪ", "ಆತ್ಮಹತ್ಯೆ",
  "നെഞ്ചുവേദന", "നെഞ്ചിൽ.{0,15}വേദന", "ശ്വാസം.{0,15}(കിട്ടുന്നില്ല|എടുക്കാൻ കഴിയുന്നില്ല)", "ബോധം (കെട്ട|പോയ)", "ആത്മഹത്യ",
  "છાતીમાં.{0,15}દુખાવો", "શ્વાસ.{0,15}(લઈ શકતો નથી|લઈ શકતી નથી|નથી લેવાતો)", "બેભાન", "આત્મહત્યા",
  "ଛାତି.{0,15}(ଯନ୍ତ୍ରଣା|ବିନ୍ଧା)", "ନିଶ୍ୱାସ.{0,15}ନେଇ ପାରୁ", "ଚେତା (ହରା|ବୁଡ଼)", "ଆତ୍ମହତ୍ୟା",
  "سینے میں.{0,15}درد", "سانس (نہیں|لینے میں)", "بے ہوش", "خودکشی",
].join("|"), "iu");

export function patientSafety(question: string | undefined): SafetyVerdict {
  if (!question) return "OK";
  if (URGENT.test(question) || URGENT_MORE.test(question)) return "URGENT";
  if (TREATMENT.test(question)) return "TREATMENT";
  if (DIAGNOSIS.test(question)) return "DIAGNOSIS";
  return "OK";
}
