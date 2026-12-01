/**
 * OWASP ASVS V2.1.7: passwords that appear at the top of public breach lists, plus local ones (Indian names, places,
 * cricket, religious and app words) that the same lists show are common here. Matched case-insensitively, also with
 * digits or symbols added at either end and common letter swaps undone (src/lib/auth/passwordPolicy.ts). A local
 * list: no password leaves the server. Extend it, never shorten it.
 */
export const COMMON_PASSWORDS: readonly string[] = [
  "123456", "123456789", "12345678", "password", "qwerty123", "qwerty", "111111", "12345", "1234567", "123123",
  "abc123", "1234567890", "password1", "iloveyou", "000000", "1q2w3e4r", "qwertyuiop", "123321", "654321", "666666",
  "987654321", "123qwe", "1qaz2wsx", "zaq12wsx", "7777777", "121212", "112233", "555555", "159753", "1q2w3e",
  "123abc", "qazwsx", "monkey", "dragon", "letmein", "football", "baseball", "welcome", "welcome1", "admin",
  "admin123", "administrator", "login", "master", "hello", "sunshine", "princess", "shadow", "superman", "batman",
  "trustno1", "michael", "jennifer", "jordan", "hunter", "ranger", "buster", "soccer", "harley", "charlie", "andrew",
  "thomas", "jessica", "ashley", "daniel", "matthew", "joshua", "robert", "computer", "freedom", "whatever",
  "starwars", "passw0rd", "p@ssword", "p@ssw0rd", "pass1234", "password123", "password12", "password1234",
  "changeme", "changeme123", "secret", "secret123", "default", "guest", "guest123", "test", "test123", "testing",
  "testing123", "demo", "demo123", "user", "user123", "root", "root123", "toor", "letmein123", "welcome123",
  "welcome@123", "iloveyou1", "lovely", "love123", "loveyou", "mylove", "india", "india123", "india@123", "bharat",
  "hindustan", "jaihind", "krishna", "krishna123", "ganesh", "ganesh123", "shivam", "sairam", "omsairam",
  "jaishriram", "jaimatadi", "mahadev", "hanuman", "durga", "lakshmi", "saraswati", "rahul", "rahul123", "priya",
  "priya123", "amit", "amit123", "pooja", "pooja123", "rohit", "sachin", "sachin123", "dhoni", "virat", "kohli",
  "cricket", "cricket123", "mumbai", "delhi", "pune", "bangalore", "chennai", "kolkata", "hyderabad", "doctor",
  "doctor123", "nurse", "nurse123", "hospital123", "patient", "patient123", "medical", "medicine", "health",
  "health123", "aarogya", "aarogya123", "qwerty12345", "asdfghjkl", "asdfgh", "zxcvbnm", "zxcvbnm123",
  "qwertyuiop123", "1qaz2wsx3edc", "qweasdzxc", "qweasd", "asdf1234", "abcd1234", "abcdef", "abcdefg", "abcdefgh",
  "11111111", "00000000", "88888888", "99999999", "12341234", "123456a", "a123456", "123456q", "1234qwer",
  "qwer1234", "q1w2e3r4", "aa123456", "abc12345", "iloveu", "baby123", "summer", "winter", "spring", "autumn",
  "monday", "sunday", "january", "december", "football1", "basketball", "tennis", "golf", "hockey", "superstar",
  "rockstar", "pokemon", "naruto", "minecraft", "fortnite", "google", "facebook", "instagram", "whatsapp", "samsung",
  "apple", "iphone", "nokia", "microsoft", "windows", "linux", "internet", "wifi", "password!", "password@",
  "passw0rd1", "letmein1", "access", "access14", "mustang", "corvette", "ferrari", "porsche", "mercedes", "yamaha",
  "honda", "suzuki", "maruti", "tata", "reliance", "infosys", "wipro", "happy", "happy123", "smile", "flower",
  "orange", "banana", "chocolate", "cookie", "pepper", "ginger", "tiger", "lion", "eagle", "falcon", "phoenix",
  "angel", "angels", "heaven", "blessed", "jesus", "christ", "allah", "bismillah", "khan", "khan123", "singh",
  "singh123", "kumar", "kumar123", "sharma", "sharma123", "patel", "patel123", "gupta", "verma", "reddy", "nair",
  "iyer", "mother", "father", "family", "family123", "friends",
];
