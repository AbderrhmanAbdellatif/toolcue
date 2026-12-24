use std::borrow::Cow;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Lower,
    Upper,
    Digit,
    Letter,
    Mark,
    Ideograph,
    Break,
}

fn kind(c: char) -> Kind {
    match c {
        'a'..='z' => Kind::Lower,
        'A'..='Z' => Kind::Upper,
        '0'..='9' => Kind::Digit,
        _ if c.is_ascii() => Kind::Break,
        '\u{0300}'..='\u{036F}'
        | '\u{0610}'..='\u{061A}'
        | '\u{0640}'
        | '\u{064B}'..='\u{065F}'
        | '\u{0670}' => Kind::Mark,
        '\u{3040}'..='\u{30FF}'
        | '\u{3400}'..='\u{4DBF}'
        | '\u{4E00}'..='\u{9FFF}'
        | '\u{AC00}'..='\u{D7AF}'
        | '\u{F900}'..='\u{FAFF}' => Kind::Ideograph,
        _ if c.is_numeric() => Kind::Digit,
        _ if c.is_uppercase() => Kind::Upper,
        _ if c.is_lowercase() => Kind::Lower,
        _ if c.is_alphabetic() => Kind::Letter,
        _ => Kind::Break,
    }
}

fn fold(c: char, out: &mut String) {
    let plain = match c {
        _ if c.is_ascii() => {
            out.push(c.to_ascii_lowercase());
            return;
        }
        'À'..='Å' | 'à'..='å' | 'Ā'..='ą' => "a",
        'Æ' | 'æ' => "ae",
        'Ç' | 'ç' | 'Ć'..='č' => "c",
        'Ð' | 'ð' | 'Ď'..='đ' => "d",
        'È'..='Ë' | 'è'..='ë' | 'Ē'..='ě' => "e",
        'Ĝ'..='ģ' => "g",
        'Ĥ'..='ħ' => "h",
        'Ì'..='Ï' | 'ì'..='ï' | 'Ĩ'..='ı' => "i",
        'Ĵ' | 'ĵ' => "j",
        'Ķ'..='ĸ' => "k",
        'Ĺ'..='ł' => "l",
        'Ñ' | 'ñ' | 'Ń'..='ŋ' => "n",
        'Ò'..='Ö' | 'Ø' | 'ò'..='ö' | 'ø' | 'Ō'..='ő' => "o",
        'Œ' | 'œ' => "oe",
        'Ŕ'..='ř' => "r",
        'Ś'..='š' | 'Ș' | 'ș' => "s",
        'ß' => "ss",
        'Ţ'..='ŧ' | 'Ț' | 'ț' => "t",
        'Ù'..='Ü' | 'ù'..='ü' | 'Ũ'..='ų' => "u",
        'Ŵ' | 'ŵ' => "w",
        'Ý' | 'ý' | 'ÿ' | 'Ŷ'..='Ÿ' => "y",
        'Ź'..='ž' => "z",
        'أ' | 'إ' | 'آ' | 'ٱ' => "ا",
        'ى' | 'ئ' | 'ی' => "ي",
        'ة' | 'ہ' => "ه",
        'ؤ' => "و",
        'ک' => "ك",
        '٠' | '۰' => "0",
        '١' | '۱' => "1",
        '٢' | '۲' => "2",
        '٣' | '۳' => "3",
        '٤' | '۴' => "4",
        '٥' | '۵' => "5",
        '٦' | '۶' => "6",
        '٧' | '۷' => "7",
        '٨' | '۸' => "8",
        '٩' | '۹' => "9",
        _ if kind(c) == Kind::Mark => return,
        _ => {
            out.extend(c.to_lowercase());
            return;
        }
    };
    out.push_str(plain);
}

/// The letters and digits of `text`, folded and joined.
pub(crate) fn compact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    text.chars()
        .filter(|c| kind(*c) != Kind::Break)
        .for_each(|c| fold(c, &mut out));
    out
}

/// A word of a text, or a whole compound name such as `createevent`.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Word {
    pub(crate) text: String,
    pub(crate) compound: bool,
}

/// Splits a text into folded words.
///
/// Names split at `_`, `-`, humps and digits, and are followed by the whole
/// name as one compound word. Scripts without spaces split into pairs.
pub(crate) fn split(text: &str) -> Vec<Word> {
    let mut splitter = Splitter::default();
    let mut chars = text.chars().peekable();
    let mut previous = Kind::Break;
    while let Some(c) = chars.next() {
        let current = kind(c);
        let next = chars.peek().map_or(Kind::Break, |n| kind(*n));
        match current {
            Kind::Break => {
                let link = matches!(c, '_' | '-') && previous != Kind::Break && next != Kind::Break;
                splitter.end_word();
                if !link {
                    splitter.end_name();
                }
            }
            Kind::Ideograph => {
                if previous != Kind::Ideograph {
                    splitter.end_word();
                    splitter.end_name();
                }
                splitter.ideograph(c, previous == Kind::Ideograph, next == Kind::Ideograph);
            }
            Kind::Mark => {}
            _ => {
                let hump = current == Kind::Upper
                    && (previous == Kind::Lower
                        || (previous == Kind::Upper && next == Kind::Lower));
                if hump || (current == Kind::Digit) != (previous == Kind::Digit) {
                    splitter.end_word();
                }
                fold(c, &mut splitter.word);
            }
        }
        if current != Kind::Mark {
            previous = current;
        }
    }
    splitter.end_word();
    splitter.end_name();
    splitter.words
}

#[derive(Default)]
struct Splitter {
    words: Vec<Word>,
    word: String,
    name_start: usize,
    last_ideograph: Option<char>,
}

impl Splitter {
    fn push(&mut self, text: String, compound: bool) {
        self.words.push(Word { text, compound });
    }

    fn end_word(&mut self) {
        if !self.word.is_empty() {
            let word = std::mem::take(&mut self.word);
            self.push(word, false);
        }
    }

    fn end_name(&mut self) {
        if self.words.len() > self.name_start + 1 {
            let name = self.words[self.name_start..]
                .iter()
                .map(|w| w.text.as_str())
                .collect();
            self.push(name, true);
        }
        self.name_start = self.words.len();
    }

    fn ideograph(&mut self, c: char, follows: bool, followed: bool) {
        match self.last_ideograph.replace(c) {
            Some(last) if follows => self.push([last, c].iter().collect(), false),
            _ if !followed => self.push(c.to_string(), false),
            _ => {}
        }
        self.name_start = self.words.len();
    }
}

/// Removes common English and Arabic endings, so that "creating" meets "create".
pub(crate) fn stem(word: &str) -> Cow<'_, str> {
    if word.starts_with(is_arabic) {
        return Cow::Borrowed(light(word));
    }
    if word.len() < 4 || !word.bytes().all(|b| b.is_ascii_lowercase()) {
        return Cow::Borrowed(word);
    }
    let mut word = word.to_string();
    plural(&mut word);
    verb(&mut word);
    noun(&mut word);
    if word.len() > 4 && word.ends_with('e') {
        word.pop();
    }
    Cow::Owned(word)
}

/// The singular of an English word, so that "queries" is "query".
pub(crate) fn singular(mut word: String) -> String {
    if word.len() > 3 && word.bytes().all(|b| b.is_ascii_lowercase()) {
        plural(&mut word);
    }
    word
}

fn cut(word: &mut String, count: usize) {
    word.truncate(word.len() - count);
}

fn ends(word: &str, endings: &[&str]) -> bool {
    endings.iter().any(|e| word.ends_with(e))
}

fn plural(word: &mut String) {
    if word.ends_with("ies") && word.len() > 4 {
        cut(word, 3);
        word.push('y');
    } else if ends(word, &["sses", "xes", "ches", "shes", "zzes"]) {
        cut(word, 2);
    } else if word.ends_with('s') && !ends(word, &["ss", "us", "is"]) {
        cut(word, 1);
    }
}

fn verb(word: &mut String) {
    let Some(ending) = ["ing", "ed"].iter().find(|e| {
        word.strip_suffix(**e)
            .is_some_and(|base| base.len() >= 3 && base.contains(['a', 'e', 'i', 'o', 'u', 'y']))
    }) else {
        return;
    };
    cut(word, ending.len());
    let mut last = word.chars().rev();
    if let (Some(a), Some(b)) = (last.next(), last.next()) {
        if a == b && word.len() > 3 && !"aeiouylsz".contains(a) {
            word.pop();
        }
    }
}

fn noun(word: &mut String) {
    for (ending, kept) in [
        ("ation", 2),
        ("ition", 2),
        ("ator", 2),
        ("ment", 0),
        ("er", 0),
    ] {
        let least = if ending == "ment" { 3 } else { 4 };
        if word.ends_with(ending) {
            if word.len() + kept >= ending.len() + least {
                cut(word, ending.len() - kept);
            }
            return;
        }
    }
}

fn is_arabic(c: char) -> bool {
    ('\u{0621}'..='\u{064A}').contains(&c)
}

/// The "light10" rules for Arabic: no article, no "and", no common endings.
fn light(word: &str) -> &str {
    let keeps = |least: usize| move |rest: &&str| rest.chars().count() >= least;
    let mut word = ["ال", "وال", "بال", "كال", "فال", "لل"]
        .iter()
        .find_map(|start| word.strip_prefix(start).filter(keeps(2)))
        .or_else(|| word.strip_prefix('و').filter(keeps(3)))
        .unwrap_or(word);
    for end in ["ها", "ان", "ات", "ون", "ين", "يه", "ه", "ي"] {
        word = word.strip_suffix(end).filter(keeps(2)).unwrap_or(word);
    }
    word
}

/// The letters that the forms of an Arabic word share, after a root sign.
///
/// Requests use verbs where descriptions use nouns. This brings "احسب"
/// (calculate) and "حساب" (calculation) together.
pub(crate) fn root(stem: &str) -> Option<String> {
    if !stem.starts_with(is_arabic) {
        return None;
    }
    let mut letters: Vec<char> = stem.chars().filter(|c| *c != 'ا').collect();
    if letters.len() > 3 && "تمينبلس".contains(letters[0]) {
        letters.remove(0);
    }
    if letters.len() > 3 {
        letters.retain(|c| *c != 'ي');
    }
    if letters.len() > 3 && "نلك".contains(letters[letters.len() - 1]) {
        letters.pop();
    }
    (letters.len() > 2).then(|| std::iter::once('√').chain(letters).collect())
}

const STOP_WORDS: &[&str] = &[
    "about", "all", "also", "am", "an", "and", "any", "are", "as", "at", "be", "because", "been",
    "but", "by", "can", "could", "did", "do", "does", "for", "from", "had", "has", "have", "he",
    "help", "her", "here", "him", "his", "how", "if", "in", "into", "is", "it", "its", "just",
    "let", "ll", "me", "my", "need", "no", "not", "of", "on", "or", "our", "out", "please", "re",
    "she", "should", "so", "some", "than", "that", "the", "their", "them", "then", "there",
    "these", "they", "this", "those", "to", "too", "up", "us", "ve", "very", "want", "was", "we",
    "were", "what", "when", "where", "which", "who", "why", "will", "with", "would", "you", "your",
    "الي", "ان", "او", "علي", "عن", "في", "مع", "من",
];

/// Whether a word says nothing about which tool is meant.
pub(crate) fn is_stop_word(word: &str) -> bool {
    (word.len() == 1 && word.is_ascii()) || STOP_WORDS.binary_search(&word).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<String> {
        split(text)
            .into_iter()
            .map(|w| {
                if w.compound {
                    format!("={}", w.text)
                } else {
                    w.text
                }
            })
            .collect()
    }

    #[test]
    fn names_split_into_words_and_keep_the_whole() {
        assert_eq!(words("create_event"), ["create", "event", "=createevent"]);
        assert_eq!(words("createEvent"), ["create", "event", "=createevent"]);
        assert_eq!(words("create-event"), ["create", "event", "=createevent"]);
        assert_eq!(words("CreateEvent"), ["create", "event", "=createevent"]);
        assert_eq!(
            words("getHTTPStatus"),
            ["get", "http", "status", "=gethttpstatus"]
        );
        assert_eq!(words("sha256"), ["sha", "256", "=sha256"]);
        assert_eq!(words("event"), ["event"]);
    }

    #[test]
    fn servers_separate_from_names() {
        assert_eq!(
            words("mcp__google_maps__find_place"),
            [
                "mcp",
                "google",
                "maps",
                "=googlemaps",
                "find",
                "place",
                "=findplace"
            ]
        );
        assert_eq!(
            words("github.createIssue"),
            ["github", "create", "issue", "=createissue"]
        );
    }

    #[test]
    fn plain_text_has_no_compounds() {
        assert_eq!(
            words("Get the weather, please!"),
            ["get", "the", "weather", "please"]
        );
        assert_eq!(words("  "), Vec::<String>::new());
        assert_eq!(words("_-_"), Vec::<String>::new());
        assert_eq!(words("--dry-run"), ["dry", "run", "=dryrun"]);
    }

    #[test]
    fn accents_and_arabic_forms_fold() {
        assert_eq!(compact("Café İSTANBUL ığüşöç"), "cafeistanbuligusoc");
        assert_eq!(compact("إِضَافَةُ"), "اضافه");
        assert_eq!(compact("Straße"), "strasse");
        assert_eq!(compact("٢٠٢٦"), "2026");
        assert_eq!(compact("cafe\u{301}"), "cafe");
    }

    #[test]
    fn short_words_keep_their_endings() {
        for word in ["gas", "file", "string", "bus", "this"] {
            assert_eq!(stem(word), word);
        }
        assert_eq!(stem("ties"), "tie");
        assert_eq!(stem("adding"), "add");
        assert_eq!(stem("stopping"), "stop");
    }

    #[test]
    fn every_accented_letter_has_a_plain_form() {
        for (letters, plain) in [
            ("ÀÅàåĀą", 'a'),
            ("ÇçĆč", 'c'),
            ("ÐðĎđ", 'd'),
            ("ÈËèëĒě", 'e'),
            ("Ĝģğ", 'g'),
            ("Ĥħ", 'h'),
            ("ÌÏìïĨıİ", 'i'),
            ("Ĵĵ", 'j'),
            ("Ķĸ", 'k'),
            ("Ĺł", 'l'),
            ("ÑñŃŋ", 'n'),
            ("ÒÖØòöøŌő", 'o'),
            ("Ŕř", 'r'),
            ("ŚšşȘș", 's'),
            ("ŢŧȚț", 't'),
            ("ÙÜùüŨų", 'u'),
            ("Ŵŵ", 'w'),
            ("ÝýÿŶŸ", 'y'),
            ("Źž", 'z'),
            ("أإآٱ", 'ا'),
            ("ىئی", 'ي'),
            ("ةہ", 'ه'),
            ("ؤ", 'و'),
            ("ک", 'ك'),
        ] {
            assert!(compact(letters).chars().all(|c| c == plain), "{letters}");
            assert_eq!(compact(letters).chars().count(), letters.chars().count());
        }
        assert_eq!(compact("ÆæŒœß"), "aeaeoeoess");
        assert_eq!(compact("٠١٢٣٤٥٦٧٨٩"), "0123456789");
        assert_eq!(compact("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
        assert_eq!(compact("Привет Γειά"), "приветγειά");
    }

    #[test]
    fn humps_digits_and_marks_beyond_ascii() {
        assert_eq!(words("getÉtat"), ["get", "etat", "=getetat"]);
        assert_eq!(words("éÉ"), ["e", "e", "=ee"]);
        assert_eq!(words("Élan"), ["elan"]);
        assert_eq!(words("v٣"), ["v", "3", "=v3"]);
        assert_eq!(words("a→b"), ["a", "b"]);
        assert_eq!(
            words("получитьПогоду"),
            ["получить", "погоду", "=получитьпогоду"]
        );
    }

    #[test]
    fn scripts_without_spaces_become_pairs() {
        assert_eq!(words("abc天气"), ["abc", "天气"]);
        assert_eq!(words("abc天"), ["abc", "天"]);
        assert_eq!(words("天 气"), ["天", "气"]);
        assert_eq!(words("天气预报"), ["天气", "气预", "预报"]);
        assert_eq!(words("图"), ["图"]);
        assert_eq!(words("查询weather"), ["查询", "weather"]);
        assert_eq!(words("get天气 now"), ["get", "天气", "now"]);
    }

    #[test]
    fn word_forms_meet() {
        for group in [
            &[
                "create", "creates", "creating", "created", "creation", "creator",
            ][..],
            &["translate", "translating", "translation", "translator"],
            &["calculate", "calculator", "calculation", "calculating"],
            &["convert", "converter", "converting", "converts"],
            &["city", "cities"],
            &["search", "searches", "searching", "searched"],
            &["pay", "payment", "payments", "pays"],
            &["run", "running", "runs"],
            &["file", "files"],
        ] {
            let stems: Vec<_> = group.iter().map(|w| stem(w).into_owned()).collect();
            assert!(
                stems.windows(2).all(|p| p[0] == p[1]),
                "{group:?} gave {stems:?}"
            );
        }
    }

    #[test]
    fn arabic_words_lose_articles_and_endings() {
        for (word, short) in [
            ("الطقس", "طقس"),
            ("والطقس", "طقس"),
            ("بالطقس", "طقس"),
            ("كالطقس", "طقس"),
            ("فالطقس", "طقس"),
            ("للطقس", "طقس"),
            ("وطقس", "طقس"),
            ("رحلة", "رحل"),
            ("رحلات", "رحل"),
            ("رحلتها", "رحلت"),
            ("مسافرون", "مسافر"),
            ("مسافرين", "مسافر"),
            ("مسافران", "مسافر"),
            ("قانونية", "قانون"),
            ("قانوني", "قانون"),
        ] {
            assert_eq!(stem(&compact(word)), short, "{word}");
        }
        for word in ["ولد", "الم", "له", "بها", "وطن"] {
            assert_eq!(stem(word), word);
        }
    }

    #[test]
    fn forms_of_an_arabic_word_share_their_letters() {
        for (letters, forms) in [
            ("√حسب", &["احسب", "حساب", "حسابات", "بحساب"][..]),
            ("√حجز", &["أحجز", "سأحجز", "نحجز", "الحجز", "لحجز"]),
            ("√بحث", &["ابحث", "يبحث", "البحث", "أبحاث"]),
            ("√قرن", &["أقارن", "مقارنة"]),
            ("√ذكر", &["ذكرني", "تذكير", "يذكرك"]),
            ("√رسل", &["أرسل", "إرسال", "رسالة", "رسائل", "نرسل"]),
            ("√رجم", &["ترجم", "ترجملي", "ترجمة"]),
            ("√بيت", &["بيت", "البيت"]),
        ] {
            for form in forms {
                let stem = stem(&compact(form)).into_owned();
                assert_eq!(root(&stem).as_deref(), Some(letters), "{form}");
            }
        }
        for word in ["ماء", "يد", "weather", "天气", ""] {
            assert_eq!(root(word), None, "{word}");
        }
    }

    #[test]
    fn short_and_foreign_words_stay() {
        for word in [
            "get", "bus", "status", "analysis", "ing", "red", "sing", "طقس", "h2",
        ] {
            assert_eq!(stem(word), word);
        }
    }

    #[test]
    fn stop_words_are_sorted() {
        assert!(STOP_WORDS.windows(2).all(|p| p[0] < p[1]));
        assert!(is_stop_word("the") && is_stop_word("a") && !is_stop_word("event"));
    }
}
