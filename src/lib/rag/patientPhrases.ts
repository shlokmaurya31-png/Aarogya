import { phrase } from "./phrases";

/**
 * RAG Phase 6b — what a patient's "no record" answer says was searched, in
 * their language: the categories of their record the AI could read (their own,
 * or a proxy's within the grant). No value, no name. The words are the team's,
 * PENDING NATIVE-SPEAKER REVIEW.
 */
const ORDER = ["LABS", "VITALS", "PRESCRIPTIONS", "ALLERGIES", "DIAGNOSES", "IMAGING", "CLINICAL_NOTES", "REFERRALS", "DISCHARGE_SUMMARIES", "UPLOADS"] as const;
type Cat = (typeof ORDER)[number];
const WORDS: Record<string, Record<Cat, string>> = {
  en: { LABS: "lab results", VITALS: "vital signs", PRESCRIPTIONS: "medicines", ALLERGIES: "allergies", DIAGNOSES: "diagnoses", IMAGING: "imaging reports", CLINICAL_NOTES: "doctors' notes", REFERRALS: "referrals", DISCHARGE_SUMMARIES: "discharge summaries", UPLOADS: "uploaded documents" },
  hi: { LABS: "लैब रिपोर्ट", VITALS: "जीवन संकेत", PRESCRIPTIONS: "दवाइयाँ", ALLERGIES: "एलर्जी", DIAGNOSES: "निदान", IMAGING: "इमेजिंग रिपोर्ट", CLINICAL_NOTES: "डॉक्टर के नोट", REFERRALS: "रेफ़रल", DISCHARGE_SUMMARIES: "डिस्चार्ज सारांश", UPLOADS: "अपलोड किए गए दस्तावेज़" },
  mr: { LABS: "लॅब अहवाल", VITALS: "जीवनचिन्हे", PRESCRIPTIONS: "औषधे", ALLERGIES: "ॲलर्जी", DIAGNOSES: "निदान", IMAGING: "इमेजिंग अहवाल", CLINICAL_NOTES: "डॉक्टरांच्या नोंदी", REFERRALS: "रेफरल", DISCHARGE_SUMMARIES: "डिस्चार्ज सारांश", UPLOADS: "अपलोड केलेली कागदपत्रे" },
  bn: { LABS: "ল্যাব রিপোর্ট", VITALS: "ভাইটাল সাইন", PRESCRIPTIONS: "ওষুধ", ALLERGIES: "অ্যালার্জি", DIAGNOSES: "রোগনির্ণয়", IMAGING: "ইমেজিং রিপোর্ট", CLINICAL_NOTES: "ডাক্তারের নোট", REFERRALS: "রেফারেল", DISCHARGE_SUMMARIES: "ডিসচার্জ সারাংশ", UPLOADS: "আপলোড করা নথি" },
  ta: { LABS: "ஆய்வக முடிவுகள்", VITALS: "உயிர் அறிகுறிகள்", PRESCRIPTIONS: "மருந்துகள்", ALLERGIES: "ஒவ்வாமைகள்", DIAGNOSES: "நோயறிதல்கள்", IMAGING: "ஸ்கேன் அறிக்கைகள்", CLINICAL_NOTES: "மருத்துவர் குறிப்புகள்", REFERRALS: "பரிந்துரைகள்", DISCHARGE_SUMMARIES: "டிஸ்சார்ஜ் சுருக்கங்கள்", UPLOADS: "பதிவேற்றிய ஆவணங்கள்" },
  te: { LABS: "ల్యాబ్ ఫలితాలు", VITALS: "వైటల్స్", PRESCRIPTIONS: "మందులు", ALLERGIES: "అలెర్జీలు", DIAGNOSES: "రోగనిర్ధారణలు", IMAGING: "స్కాన్ నివేదికలు", CLINICAL_NOTES: "డాక్టర్ నోట్స్", REFERRALS: "రిఫరల్స్", DISCHARGE_SUMMARIES: "డిశ్చార్జ్ సారాంశాలు", UPLOADS: "అప్‌లోడ్ చేసిన పత్రాలు" },
  kn: { LABS: "ಲ್ಯಾಬ್ ಫಲಿತಾಂಶಗಳು", VITALS: "ವೈಟಲ್ಸ್", PRESCRIPTIONS: "ಔಷಧಗಳು", ALLERGIES: "ಅಲರ್ಜಿಗಳು", DIAGNOSES: "ರೋಗನಿರ್ಣಯಗಳು", IMAGING: "ಸ್ಕ್ಯಾನ್ ವರದಿಗಳು", CLINICAL_NOTES: "ವೈದ್ಯರ ಟಿಪ್ಪಣಿಗಳು", REFERRALS: "ರೆಫರಲ್‌ಗಳು", DISCHARGE_SUMMARIES: "ಡಿಸ್ಚಾರ್ಜ್ ಸಾರಾಂಶಗಳು", UPLOADS: "ಅಪ್‌ಲೋಡ್ ಮಾಡಿದ ದಾಖಲೆಗಳು" },
  ml: { LABS: "ലാബ് ഫലങ്ങൾ", VITALS: "വൈറ്റൽസ്", PRESCRIPTIONS: "മരുന്നുകൾ", ALLERGIES: "അലർജികൾ", DIAGNOSES: "രോഗനിർണയങ്ങൾ", IMAGING: "സ്കാൻ റിപ്പോർട്ടുകൾ", CLINICAL_NOTES: "ഡോക്ടറുടെ കുറിപ്പുകൾ", REFERRALS: "റഫറലുകൾ", DISCHARGE_SUMMARIES: "ഡിസ്ചാർജ് സംഗ്രഹങ്ങൾ", UPLOADS: "അപ്‌ലോഡ് ചെയ്ത രേഖകൾ" },
  gu: { LABS: "લેબ પરિણામો", VITALS: "વાઇટલ્સ", PRESCRIPTIONS: "દવાઓ", ALLERGIES: "એલર્જી", DIAGNOSES: "નિદાન", IMAGING: "સ્કેન રિપોર્ટ", CLINICAL_NOTES: "ડૉક્ટરની નોંધો", REFERRALS: "રેફરલ", DISCHARGE_SUMMARIES: "ડિસ્ચાર્જ સારાંશ", UPLOADS: "અપલોડ કરેલા દસ્તાવેજો" },
  or: { LABS: "ଲ୍ୟାବ ଫଳାଫଳ", VITALS: "ଭାଇଟାଲ", PRESCRIPTIONS: "ଔଷଧ", ALLERGIES: "ଆଲର୍ଜି", DIAGNOSES: "ରୋଗ ନିର୍ଣ୍ଣୟ", IMAGING: "ସ୍କାନ ରିପୋର୍ଟ", CLINICAL_NOTES: "ଡାକ୍ତରଙ୍କ ନୋଟ", REFERRALS: "ରେଫରାଲ", DISCHARGE_SUMMARIES: "ଡିସଚାର୍ଜ ସାରାଂଶ", UPLOADS: "ଅପଲୋଡ ହୋଇଥିବା ଦଲିଲ" },
  ur: { LABS: "لیب کے نتائج", VITALS: "وائٹلز", PRESCRIPTIONS: "ادویات", ALLERGIES: "الرجیاں", DIAGNOSES: "تشخیصات", IMAGING: "اسکین رپورٹس", CLINICAL_NOTES: "ڈاکٹر کے نوٹس", REFERRALS: "ریفرلز", DISCHARGE_SUMMARIES: "ڈسچارج خلاصے", UPLOADS: "اپ لوڈ کی گئی دستاویزات" },
};

/** "Searched: lab results, medicines, …" in the reader's language, for the categories the scope allows. */
export function searchedLine(language: string, categories: readonly string[]): string {
  const words = WORDS[language] ?? WORDS.en;
  const have = new Set(categories);
  const list = ORDER.filter((c) => have.has(c)).map((c) => words[c]);
  return `${phrase(language, "searched")} ${list.join(language === "ur" ? "، " : ", ")}.`;
}

export const PATIENT_PHRASE_LANGUAGES = Object.keys(WORDS);
