import type { LanguageCode } from "@/lib/i18nShell";

/**
 * Messaging (docs/MESSAGING_DESIGN.md §4) — THE closed catalogue of WhatsApp and SMS texts. Nothing else is ever sent
 * on these channels: no staff free text. Each template has a version, its text in the 11 app languages (machine
 * translations, PENDING NATIVE REVIEW: `review` says so), and the only variables it may carry, each of a closed kind
 * (a link to Aarogya, a 6-digit code, a time). No variable can carry a medicine, test, value, diagnosis, specialty or
 * facility type: the unit test refuses one that could. The sender's name is a prefix the patient opts into.
 */
export type TemplateId = "RX_READY" | "FOLLOW_UP_TOMORROW" | "ACCESS_REQUEST_WAITING" | "CONSENT_CODE" | "OPT_IN_CONFIRMED" | "REMINDER_DUE" | "LAB_REPORT_READY" | "STAFF_CRITICAL_ALERT" | "LAB_CONTACT_DOCTOR" | "FAMILY_REPORT_READY" | "LAB_REPORT_AMENDED";
export type VarKind = "link" | "code";
export interface TemplateDef {
  version: number;
  vars: Partial<Record<"link" | "code", VarKind>>;
  /** Token links open prescriptions only; every other link needs sign-in. */
  link: "TOKEN" | "SIGN_IN" | null;
  review: "PENDING_NATIVE_REVIEW";
  text: Record<LanguageCode, string>;
}

export const TEMPLATES: Record<TemplateId, TemplateDef> = {
  // Clinic pilot: to a proxy with the rights for that record category. Never the family member's name or any detail.
  FAMILY_REPORT_READY: {
    version: 1, vars: {}, link: null, review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "A report for a family member is ready.",
      hi: "परिवार के एक सदस्य की रिपोर्ट तैयार है।",
      bn: "পরিবারের একজন সদস্যের রিপোর্ট তৈরি।",
      mr: "कुटुंबातील एका सदस्याचा अहवाल तयार आहे.",
      te: "కుటుంబ సభ్యుని నివేదిక సిద్ధంగా ఉంది.",
      ta: "குடும்ப உறுப்பினர் ஒருவரின் அறிக்கை தயார்.",
      gu: "પરિવારના એક સભ્યનો રિપોર્ટ તૈયાર છે.",
      ur: "خاندان کے ایک فرد کی رپورٹ تیار ہے۔",
      kn: "ಕುಟುಂಬದ ಸದಸ್ಯರೊಬ್ಬರ ವರದಿ ಸಿದ್ಧವಾಗಿದೆ.",
      or: "ପରିବାରର ଜଣେ ସଦସ୍ୟଙ୍କ ରିପୋର୍ଟ ପ୍ରସ୍ତୁତ।",
      ml: "ഒരു കുടുംബാംഗത്തിന്റെ റിപ്പോർട്ട് തയ്യാറാണ്.",
    },
  },
  // Clinic pilot: to a doctor (their own opt-in), a critical result waits for them. No patient, test, value or link:
  // a lock screen shows it, and the doctor opens Aarogya themselves.
  STAFF_CRITICAL_ALERT: {
    version: 1, vars: {}, link: null, review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "A critical result needs your attention. Open Aarogya.",
      hi: "एक गंभीर नतीजे पर आपका ध्यान चाहिए। Aarogya खोलें।",
      bn: "একটি গুরুতর ফলাফলে আপনার মনোযোগ দরকার। Aarogya খুলুন।",
      mr: "एका गंभीर निकालाकडे तुमचे लक्ष हवे आहे. Aarogya उघडा.",
      te: "ఒక తీవ్రమైన ఫలితానికి మీ శ్రద్ధ అవసరం. Aarogya తెరవండి.",
      ta: "ஒரு தீவிர முடிவுக்கு உங்கள் கவனம் தேவை. Aarogya-வைத் திறக்கவும்.",
      gu: "એક ગંભીર પરિણામ પર તમારું ધ્યાન જરૂરી છે. Aarogya ખોલો.",
      ur: "ایک سنگین نتیجے پر آپ کی توجہ درکار ہے۔ Aarogya کھولیں۔",
      kn: "ಒಂದು ಗಂಭೀರ ಫಲಿತಾಂಶಕ್ಕೆ ನಿಮ್ಮ ಗಮನ ಬೇಕು. Aarogya ತೆರೆಯಿರಿ.",
      or: "ଏକ ଗୁରୁତର ଫଳାଫଳ ପାଇଁ ଆପଣଙ୍କ ଧ୍ୟାନ ଦରକାର। Aarogya ଖୋଲନ୍ତୁ।",
      ml: "ഒരു ഗുരുതര ഫലത്തിന് നിങ്ങളുടെ ശ്രദ്ധ ആവശ്യമാണ്. Aarogya തുറക്കുക.",
    },
  },
  // Clinic pilot: no doctor at the clinic acknowledged a critical result in time: the patient is asked to contact
  // their doctor. Never the test, value or lab; the link needs sign-in.
  LAB_CONTACT_DOCTOR: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Please contact your doctor today about a recent test result. Open Aarogya: {link}",
      hi: "कृपया हाल के एक जाँच नतीजे के बारे में आज ही अपने डॉक्टर से संपर्क करें। Aarogya खोलें: {link}",
      bn: "সাম্প্রতিক একটি পরীক্ষার ফলাফল নিয়ে আজই আপনার ডাক্তারের সঙ্গে যোগাযোগ করুন। Aarogya খুলুন: {link}",
      mr: "अलीकडील एका तपासणी निकालाबद्दल कृपया आजच तुमच्या डॉक्टरांशी संपर्क साधा. Aarogya उघडा: {link}",
      te: "ఇటీవలి ఒక పరీక్ష ఫలితం గురించి దయచేసి ఈరోజే మీ వైద్యుడిని సంప్రదించండి. Aarogya తెరవండి: {link}",
      ta: "சமீபத்திய ஒரு பரிசோதனை முடிவு குறித்து இன்றே உங்கள் மருத்துவரைத் தொடர்பு கொள்ளுங்கள். Aarogya-வைத் திறக்கவும்: {link}",
      gu: "તાજેતરના એક તપાસ પરિણામ વિશે કૃપા કરી આજે જ તમારા ડૉક્ટરનો સંપર્ક કરો. Aarogya ખોલો: {link}",
      ur: "براہ کرم حالیہ ایک ٹیسٹ کے نتیجے کے بارے میں آج ہی اپنے ڈاکٹر سے رابطہ کریں۔ Aarogya کھولیں: {link}",
      kn: "ಇತ್ತೀಚಿನ ಒಂದು ಪರೀಕ್ಷಾ ಫಲಿತಾಂಶದ ಬಗ್ಗೆ ದಯವಿಟ್ಟು ಇಂದೇ ನಿಮ್ಮ ವೈದ್ಯರನ್ನು ಸಂಪರ್ಕಿಸಿ. Aarogya ತೆರೆಯಿರಿ: {link}",
      or: "ସାମ୍ପ୍ରତିକ ଏକ ପରୀକ୍ଷା ଫଳାଫଳ ବିଷୟରେ ଦୟାକରି ଆଜି ହିଁ ଆପଣଙ୍କ ଡାକ୍ତରଙ୍କ ସହ ଯୋଗାଯୋଗ କରନ୍ତୁ। Aarogya ଖୋଲନ୍ତୁ: {link}",
      ml: "അടുത്തിടെയുള്ള ഒരു പരിശോധനാ ഫലത്തെക്കുറിച്ച് ദയവായി ഇന്നുതന്നെ നിങ്ങളുടെ ഡോക്ടറെ ബന്ധപ്പെടുക. Aarogya തുറക്കുക: {link}",
    },
  },
  // Labs: a report is ready. Never the test, value or lab name (a lock screen shows it); the link needs sign-in.
  LAB_REPORT_READY: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Your lab report is ready. See it in Aarogya: {link}",
      hi: "आपकी लैब रिपोर्ट तैयार है। Aarogya में देखें: {link}",
      bn: "আপনার ল্যাব রিপোর্ট তৈরি। Aarogya-তে দেখুন: {link}",
      mr: "तुमचा लॅब अहवाल तयार आहे. Aarogya मध्ये पहा: {link}",
      te: "మీ ల్యాబ్ నివేదిక సిద్ధంగా ఉంది. Aarogyaలో చూడండి: {link}",
      ta: "உங்கள் ஆய்வக அறிக்கை தயார். Aarogya-வில் பாருங்கள்: {link}",
      gu: "તમારો લેબ રિપોર્ટ તૈયાર છે. Aarogya માં જુઓ: {link}",
      ur: "آپ کی لیب رپورٹ تیار ہے۔ Aarogya میں دیکھیں: {link}",
      kn: "ನಿಮ್ಮ ಲ್ಯಾಬ್ ವರದಿ ಸಿದ್ಧವಾಗಿದೆ. Aarogya ನಲ್ಲಿ ನೋಡಿ: {link}",
      or: "ଆପଣଙ୍କ ଲ୍ୟାବ ରିପୋର୍ଟ ପ୍ରସ୍ତୁତ। Aarogya ରେ ଦେଖନ୍ତୁ: {link}",
      ml: "നിങ്ങളുടെ ലാബ് റിപ്പോർട്ട് തയ്യാറാണ്. Aarogya-ൽ കാണുക: {link}",
    },
  },
  // Clinic pilot: a released lab report was corrected by the lab. Never the test, value or reason; sign-in link.
  LAB_REPORT_AMENDED: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Your lab report was updated by the lab. See it in Aarogya: {link}",
      hi: "लैब ने आपकी रिपोर्ट अपडेट की है। Aarogya में देखें: {link}",
      bn: "ল্যাব আপনার রিপোর্ট আপডেট করেছে। Aarogya-তে দেখুন: {link}",
      mr: "लॅबने तुमचा अहवाल अद्ययावत केला आहे. Aarogya मध्ये पहा: {link}",
      te: "ల్యాబ్ మీ నివేదికను నవీకరించింది. Aarogyaలో చూడండి: {link}",
      ta: "ஆய்வகம் உங்கள் அறிக்கையைப் புதுப்பித்துள்ளது. Aarogya-வில் பாருங்கள்: {link}",
      gu: "લેબે તમારો રિપોર્ટ અપડેટ કર્યો છે. Aarogya માં જુઓ: {link}",
      ur: "لیب نے آپ کی رپورٹ اپ ڈیٹ کی ہے۔ Aarogya میں دیکھیں: {link}",
      kn: "ಲ್ಯಾಬ್ ನಿಮ್ಮ ವರದಿಯನ್ನು ನವೀಕರಿಸಿದೆ. Aarogya ನಲ್ಲಿ ನೋಡಿ: {link}",
      or: "ଲ୍ୟାବ ଆପଣଙ୍କ ରିପୋର୍ଟ ଅପଡେଟ କରିଛି। Aarogya ରେ ଦେଖନ୍ତୁ: {link}",
      ml: "ലാബ് നിങ്ങളുടെ റിപ്പോർട്ട് പുതുക്കി. Aarogya-ൽ കാണുക: {link}",
    },
  },
  // Patient experience: a medicine reminder the person turned on. Never the medicine's name (a lock screen shows it).
  REMINDER_DUE: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Reminder: it's time for your medicine. Mark it in Aarogya: {link}",
      hi: "याद दिलाना: आपकी दवा का समय हो गया है। Aarogya में दर्ज करें: {link}",
      bn: "মনে করিয়ে দেওয়া: আপনার ওষুধের সময় হয়েছে। Aarogya-তে চিহ্নিত করুন: {link}",
      mr: "आठवण: तुमच्या औषधाची वेळ झाली आहे. Aarogya मध्ये नोंदवा: {link}",
      te: "గుర్తుచేత: మీ మందు వేసుకునే సమయం అయింది. Aarogyaలో గుర్తించండి: {link}",
      ta: "நினைவூட்டல்: உங்கள் மருந்து நேரம் ஆகிவிட்டது. Aarogya-வில் குறிக்கவும்: {link}",
      gu: "યાદ અપાવવું: તમારી દવાનો સમય થઈ ગયો છે. Aarogya માં નોંધો: {link}",
      ur: "یاد دہانی: آپ کی دوا کا وقت ہو گیا ہے۔ Aarogya میں درج کریں: {link}",
      kn: "ನೆನಪು: ನಿಮ್ಮ ಔಷಧಿಯ ಸಮಯವಾಗಿದೆ. Aarogya ನಲ್ಲಿ ಗುರುತಿಸಿ: {link}",
      or: "ମନେ ପକାଇବା: ଆପଣଙ୍କ ଔଷଧର ସମୟ ହୋଇଗଲା। Aarogya ରେ ଚିହ୍ନିତ କରନ୍ତୁ: {link}",
      ml: "ഓർമ്മപ്പെടുത്തൽ: നിങ്ങളുടെ മരുന്നിന്റെ സമയമായി. Aarogya-ൽ രേഖപ്പെടുത്തുക: {link}",
    },
  },
  RX_READY: {
    version: 1, vars: { link: "link" }, link: "TOKEN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "You have a new prescription. Open: {link}",
      hi: "आपका नया पर्चा आया है। खोलें: {link}",
      bn: "আপনার একটি নতুন প্রেসক্রিপশন এসেছে। খুলুন: {link}",
      mr: "तुमचे नवीन प्रिस्क्रिप्शन आले आहे. उघडा: {link}",
      te: "మీకు కొత్త ప్రిస్క్రిప్షన్ వచ్చింది. తెరవండి: {link}",
      ta: "உங்களுக்கு புதிய மருந்துச் சீட்டு வந்துள்ளது. திறக்க: {link}",
      gu: "તમારું નવું પ્રિસ્ક્રિપ્શન આવ્યું છે. ખોલો: {link}",
      ur: "آپ کا نیا نسخہ آ گیا ہے۔ کھولیں: {link}",
      kn: "ನಿಮಗೆ ಹೊಸ ಪ್ರಿಸ್ಕ್ರಿಪ್ಷನ್ ಬಂದಿದೆ. ತೆರೆಯಿರಿ: {link}",
      or: "ଆପଣଙ୍କର ଏକ ନୂଆ ପ୍ରେସକ୍ରିପସନ୍ ଆସିଛି। ଖୋଲନ୍ତୁ: {link}",
      ml: "നിങ്ങൾക്ക് പുതിയ കുറിപ്പടി ലഭിച്ചു. തുറക്കുക: {link}",
    },
  },
  FOLLOW_UP_TOMORROW: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Reminder: you have a follow-up visit tomorrow. {link}",
      hi: "याद दिलाना: कल आपकी फ़ॉलो-अप विज़िट है। {link}",
      bn: "মনে করিয়ে দেওয়া: আগামীকাল আপনার ফলো-আপ ভিজিট আছে। {link}",
      mr: "आठवण: उद्या तुमची फॉलो-अप भेट आहे. {link}",
      te: "గుర్తుచేత: రేపు మీ ఫాలో-అప్ సందర్శన ఉంది. {link}",
      ta: "நினைவூட்டல்: நாளை உங்களுக்கு மறுபரிசோதனை வருகை உள்ளது. {link}",
      gu: "યાદ અપાવવું: આવતીકાલે તમારી ફોલો-અપ મુલાકાત છે. {link}",
      ur: "یاد دہانی: کل آپ کی فالو اپ ملاقات ہے۔ {link}",
      kn: "ಜ್ಞಾಪನೆ: ನಾಳೆ ನಿಮ್ಮ ಫಾಲೋ-ಅಪ್ ಭೇಟಿ ಇದೆ. {link}",
      or: "ସ୍ମାରକ: କାଲି ଆପଣଙ୍କର ଫଲୋ-ଅପ୍ ସାକ୍ଷାତ ଅଛି। {link}",
      ml: "ഓർമ്മപ്പെടുത്തൽ: നാളെ നിങ്ങളുടെ ഫോളോ-അപ്പ് സന്ദർശനമുണ്ട്. {link}",
    },
  },
  ACCESS_REQUEST_WAITING: {
    version: 1, vars: { link: "link" }, link: "SIGN_IN", review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Someone asked to see your record. Open Aarogya to decide: {link}",
      hi: "किसी ने आपका रिकॉर्ड देखने की अनुमति माँगी है। फ़ैसला करने के लिए Aarogya खोलें: {link}",
      bn: "কেউ আপনার রেকর্ড দেখার অনুমতি চেয়েছেন। সিদ্ধান্ত নিতে Aarogya খুলুন: {link}",
      mr: "कोणीतरी तुमचे रेकॉर्ड पाहण्याची परवानगी मागितली आहे. निर्णय घेण्यासाठी Aarogya उघडा: {link}",
      te: "ఎవరో మీ రికార్డును చూడటానికి అనుమతి అడిగారు. నిర్ణయించడానికి Aarogya తెరవండి: {link}",
      ta: "ஒருவர் உங்கள் பதிவைப் பார்க்க அனுமதி கேட்டுள்ளார். முடிவு செய்ய Aarogya-வைத் திறக்கவும்: {link}",
      gu: "કોઈએ તમારો રેકોર્ડ જોવાની પરવાનગી માંગી છે. નિર્ણય લેવા Aarogya ખોલો: {link}",
      ur: "کسی نے آپ کا ریکارڈ دیکھنے کی اجازت مانگی ہے۔ فیصلہ کرنے کے لیے Aarogya کھولیں: {link}",
      kn: "ಯಾರೋ ನಿಮ್ಮ ದಾಖಲೆಯನ್ನು ನೋಡಲು ಅನುಮತಿ ಕೇಳಿದ್ದಾರೆ. ನಿರ್ಧರಿಸಲು Aarogya ತೆರೆಯಿರಿ: {link}",
      or: "କେହି ଆପଣଙ୍କ ରେକର୍ଡ ଦେଖିବାକୁ ଅନୁମତି ମାଗିଛନ୍ତି। ନିଷ୍ପତ୍ତି ନେବାକୁ Aarogya ଖୋଲନ୍ତୁ: {link}",
      ml: "ആരോ നിങ്ങളുടെ രേഖ കാണാൻ അനുമതി ചോദിച്ചു. തീരുമാനിക്കാൻ Aarogya തുറക്കുക: {link}",
    },
  },
  CONSENT_CODE: {
    version: 1, vars: { code: "code" }, link: null, review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "Your Aarogya code is {code}. Tell it only to the clinic you are at, in person. It expires in 10 minutes.",
      hi: "आपका Aarogya कोड {code} है। इसे केवल उसी क्लिनिक को, आमने-सामने बताएँ जहाँ आप हैं। यह 10 मिनट में समाप्त हो जाएगा।",
      bn: "আপনার Aarogya কোড {code}। এটি শুধু যে ক্লিনিকে আছেন সেখানে, সামনাসামনি বলুন। এটি 10 মিনিটে শেষ হয়ে যাবে।",
      mr: "तुमचा Aarogya कोड {code} आहे. तो फक्त तुम्ही जिथे आहात त्या क्लिनिकला, समोरासमोर सांगा. तो 10 मिनिटांत संपेल.",
      te: "మీ Aarogya కోడ్ {code}. దీన్ని మీరు ఉన్న క్లినిక్‌కు మాత్రమే, ఎదురుగా చెప్పండి. ఇది 10 నిమిషాల్లో ముగుస్తుంది.",
      ta: "உங்கள் Aarogya குறியீடு {code}. நீங்கள் இருக்கும் கிளினிக்கிடம் மட்டும், நேரில் சொல்லுங்கள். இது 10 நிமிடங்களில் காலாவதியாகும்.",
      gu: "તમારો Aarogya કોડ {code} છે. તે ફક્ત તમે જ્યાં છો તે ક્લિનિકને, રૂબરૂ જણાવો. તે 10 મિનિટમાં સમાપ્ત થશે.",
      ur: "آپ کا Aarogya کوڈ {code} ہے۔ اسے صرف اسی کلینک کو، آمنے سامنے بتائیں جہاں آپ ہیں۔ یہ 10 منٹ میں ختم ہو جائے گا۔",
      kn: "ನಿಮ್ಮ Aarogya ಕೋಡ್ {code}. ಇದನ್ನು ನೀವು ಇರುವ ಕ್ಲಿನಿಕ್‌ಗೆ ಮಾತ್ರ, ಮುಖಾಮುಖಿಯಾಗಿ ಹೇಳಿ. ಇದು 10 ನಿಮಿಷಗಳಲ್ಲಿ ಮುಕ್ತಾಯವಾಗುತ್ತದೆ.",
      or: "ଆପଣଙ୍କ Aarogya କୋଡ୍ {code}। ଏହାକୁ କେବଳ ଆପଣ ଥିବା କ୍ଲିନିକକୁ, ସାମ୍ନାସାମ୍ନି କୁହନ୍ତୁ। ଏହା 10 ମିନିଟରେ ସମାପ୍ତ ହେବ।",
      ml: "നിങ്ങളുടെ Aarogya കോഡ് {code} ആണ്. നിങ്ങൾ ഉള്ള ക്ലിനിക്കിനോട് മാത്രം, നേരിട്ട് പറയുക. ഇത് 10 മിനിറ്റിൽ കാലഹരണപ്പെടും.",
    },
  },
  OPT_IN_CONFIRMED: {
    version: 1, vars: {}, link: null, review: "PENDING_NATIVE_REVIEW",
    text: {
      en: "You'll get Aarogya messages on this number. Reply STOP to end.",
      hi: "अब आपको इस नंबर पर Aarogya के संदेश मिलेंगे। बंद करने के लिए STOP लिखकर भेजें।",
      bn: "এখন থেকে এই নম্বরে Aarogya-র বার্তা পাবেন। বন্ধ করতে STOP লিখে পাঠান।",
      mr: "आता तुम्हाला या नंबरवर Aarogya चे संदेश मिळतील. बंद करण्यासाठी STOP पाठवा.",
      te: "ఇకపై ఈ నంబర్‌కు Aarogya సందేశాలు వస్తాయి. ఆపడానికి STOP అని పంపండి.",
      ta: "இனி இந்த எண்ணுக்கு Aarogya செய்திகள் வரும். நிறுத்த STOP என அனுப்பவும்.",
      gu: "હવે તમને આ નંબર પર Aarogya ના સંદેશા મળશે. બંધ કરવા STOP મોકલો.",
      ur: "اب آپ کو اس نمبر پر Aarogya کے پیغامات ملیں گے۔ بند کرنے کے لیے STOP بھیجیں۔",
      kn: "ಇನ್ನು ಮುಂದೆ ಈ ಸಂಖ್ಯೆಗೆ Aarogya ಸಂದೇಶಗಳು ಬರುತ್ತವೆ. ನಿಲ್ಲಿಸಲು STOP ಕಳುಹಿಸಿ.",
      or: "ବର୍ତ୍ତମାନ ଆପଣ ଏହି ନମ୍ବରରେ Aarogya ବାର୍ତ୍ତା ପାଇବେ। ବନ୍ଦ କରିବାକୁ STOP ପଠାନ୍ତୁ।",
      ml: "ഇനി ഈ നമ്പറിൽ Aarogya സന്ദേശങ്ങൾ ലഭിക്കും. നിർത്താൻ STOP അയയ്ക്കുക.",
    },
  },
};

export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[];
const LANGS: readonly LanguageCode[] = ["en", "hi", "bn", "mr", "te", "ta", "gu", "ur", "kn", "or", "ml"];

export function messagingLanguage(lang: string | null | undefined): LanguageCode {
  return (LANGS as readonly string[]).includes(lang ?? "") ? (lang as LanguageCode) : "en";
}

/** Only Aarogya's own pages, by path; a code is 6 digits. Anything else is refused, never sent. */
function checkVar(kind: VarKind, value: string, base: string): boolean {
  if (kind === "code") return /^\d{6}$/.test(value);
  return value.startsWith(`${base}/`) && /^[A-Za-z0-9:/._~?=&-]{1,200}$/.test(value);
}

export class TemplateRefused extends Error {}

/**
 * The text to send. `sender` (the clinic's name) is shown only when the patient chose "show the sender's name":
 * a prefix, the same in every language.
 */
export function renderTemplate(id: TemplateId, vars: Partial<Record<"link" | "code", string>>, lang: string, opts: { base: string; sender?: string | null }): string {
  const t = TEMPLATES[id];
  if (!t) throw new TemplateRefused("unknown template");
  for (const k of Object.keys(vars)) if (!(k in t.vars)) throw new TemplateRefused(`variable ${k} is not allowed in ${id}`);
  let text = t.text[messagingLanguage(lang)];
  for (const [k, kind] of Object.entries(t.vars) as ["link" | "code", VarKind][]) {
    const v = vars[k];
    if (v === undefined || !checkVar(kind, v, opts.base)) throw new TemplateRefused(`variable ${k} missing or not a ${kind}`);
    text = text.replace(`{${k}}`, v);
  }
  const sender = opts.sender?.replace(/[^\p{L}\p{N} .&'-]/gu, "").trim().slice(0, 40);
  return sender ? `${sender}: ${text}` : text;
}

/** For logs and screens: the last 4 digits only. */
export function maskPhone(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? `******${d.slice(-4)}` : "****";
}
