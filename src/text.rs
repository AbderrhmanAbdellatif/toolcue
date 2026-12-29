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
        '\u{2000}'..='\u{206F}' => Kind::Break,
        '\u{0300}'..='\u{036F}'
        | '\u{0610}'..='\u{061A}'
        | '\u{0640}'
        | '\u{064B}'..='\u{065F}'
        | '\u{0670}' => Kind::Mark,
        // Thai, Lao, Burmese and Khmer, without their digits and punctuation.
        '\u{0E01}'..='\u{0E3A}'
        | '\u{0E40}'..='\u{0E4E}'
        | '\u{0E81}'..='\u{0ECE}'
        | '\u{0EDC}'..='\u{0EDF}'
        | '\u{1000}'..='\u{103F}'
        | '\u{1050}'..='\u{108F}'
        | '\u{109A}'..='\u{109D}'
        | '\u{1780}'..='\u{17D3}'
        | '\u{17D7}'
        | '\u{17DC}'..='\u{17DD}'
        | '\u{3040}'..='\u{30FF}'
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
        'À'..='Å' | 'à'..='å' | 'Ā'..='ą' | 'Ạ'..='ặ' => "a",
        'Æ' | 'æ' => "ae",
        'Ç' | 'ç' | 'Ć'..='č' => "c",
        'Ð' | 'ð' | 'Ď'..='đ' => "d",
        'È'..='Ë' | 'è'..='ë' | 'Ē'..='ě' | 'Ẹ'..='ệ' => "e",
        'Ĝ'..='ģ' => "g",
        'Ĥ'..='ħ' => "h",
        'Ì'..='Ï' | 'ì'..='ï' | 'Ĩ'..='ı' | 'Ỉ'..='ị' => "i",
        'Ĵ' | 'ĵ' => "j",
        'Ķ'..='ĸ' => "k",
        'Ĺ'..='ł' => "l",
        'Ñ' | 'ñ' | 'Ń'..='ŋ' => "n",
        'Ò'..='Ö' | 'Ø' | 'ò'..='ö' | 'ø' | 'Ō'..='ő' | 'Ơ' | 'ơ' | 'Ọ'..='ợ' => "o",
        'Œ' | 'œ' => "oe",
        'Ŕ'..='ř' => "r",
        'Ś'..='š' | 'Ș' | 'ș' => "s",
        'ß' => "ss",
        'Ţ'..='ŧ' | 'Ț' | 'ț' => "t",
        'Ù'..='Ü' | 'ù'..='ü' | 'Ũ'..='ų' | 'Ư' | 'ư' | 'Ụ'..='ự' => "u",
        'Ŵ' | 'ŵ' => "w",
        'Ý' | 'ý' | 'ÿ' | 'Ŷ'..='Ÿ' | 'Ỳ'..='ỹ' => "y",
        'Ź'..='ž' => "z",
        'Ά' | 'ά' => "α",
        'Έ' | 'έ' => "ε",
        'Ή' | 'ή' => "η",
        'Ί' | 'Ϊ' | 'ί' | 'ϊ' | 'ΐ' => "ι",
        'Ό' | 'ό' => "ο",
        'Ύ' | 'Ϋ' | 'ύ' | 'ϋ' | 'ΰ' => "υ",
        'Ώ' | 'ώ' => "ω",
        'Ѐ' | 'Ё' | 'ѐ' | 'ё' => "е",
        'Й' | 'Ѝ' | 'й' | 'ѝ' => "и",
        'Ї' | 'ї' => "і",
        'Ў' | 'ў' => "у",
        'Ѓ' | 'ѓ' => "г",
        'Ќ' | 'ќ' => "к",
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

/// Japanese letters, each followed by the one that it is with the sound mark U+3099.
const VOICED: &str = "うゔかがきぎくぐけげこごさざしじすずせぜそぞただちぢ\
    つづてでとどはばひびふぶへべほぼゝゞ\
    ウヴカガキギクグケゲコゴサザシジスズセゼソゾタダチヂ\
    ツヅテデトドハバヒビフブヘベホボワヷヰヸヱヹヲヺヽヾ";
/// The same for U+309A.
const HALF_VOICED: &str = "はぱひぴふぷへぺほぽハパヒピフプヘペホポ";

/// The Japanese or Korean letter that a letter and the part after it make, as in NFC of Unicode.
fn join(letter: char, part: char) -> Option<char> {
    let partner = |pairs: &str| {
        let mut letters = pairs.chars();
        while let Some(plain) = letters.next() {
            let whole = letters.next();
            if plain == letter {
                return whole;
            }
        }
        None
    };
    let (first, second) = (u32::from(letter), u32::from(part));
    match (first, second) {
        (_, 0x3099) => partner(VOICED),
        (_, 0x309A) => partner(HALF_VOICED),
        (0x1100..=0x1112, 0x1161..=0x1175) => {
            char::from_u32(0xAC00 + (first - 0x1100) * 588 + (second - 0x1161) * 28)
        }
        (0xAC00..=0xD7A3, 0x11A8..=0x11C2) if (first - 0xAC00) % 28 == 0 => {
            char::from_u32(first + second - 0x11A7)
        }
        _ => None,
    }
}

/// The text with every Japanese and Korean letter in one piece.
fn whole(text: &str) -> Cow<'_, str> {
    let is_part = |c| matches!(c, '\u{1161}'..='\u{11C2}' | '\u{3099}' | '\u{309A}');
    if text.is_ascii() || !text.contains(is_part) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let joined = out.chars().next_back().and_then(|last| join(last, c));
        if joined.is_some() {
            out.pop();
        }
        out.push(joined.unwrap_or(c));
    }
    Cow::Owned(out)
}

/// The letters and digits of `text`, folded and joined.
pub(crate) fn compact(text: &str) -> String {
    let text = &whole(text);
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_ref();
    loop {
        rest = take_plain(rest, &mut out);
        let mut chars = rest.chars();
        let Some(c) = chars.next() else {
            return out;
        };
        rest = chars.as_str();
        if kind(c) != Kind::Break {
            fold(c, &mut out);
        }
    }
}

/// Moves the lower case ASCII letters at the start of a text, and returns what follows them.
fn take_plain<'a>(text: &'a str, out: &mut String) -> &'a str {
    let count = text.bytes().take_while(u8::is_ascii_lowercase).count();
    let (plain, rest) = text.split_at(count);
    out.push_str(plain);
    rest
}

/// A word of a text, or a whole compound name such as `createevent`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Word<'a> {
    pub(crate) text: &'a str,
    pub(crate) compound: bool,
    marked: bool,
}

impl Word<'_> {
    /// Whether a word says nothing about which tool is meant. With their marks, "iş" (job in
    /// Turkish) and "thẻ" (card in Vietnamese) are not the English words "is" and "the".
    pub(crate) fn is_stop_word(&self) -> bool {
        let is_foreign = self.marked && self.text.len() > 1 && self.text.is_ascii();
        !is_foreign && is_stop_word(self.text)
    }
}

/// The folded words of a text. Reading the next one uses the same memory again.
#[derive(Clone, Default)]
pub(crate) struct Words {
    letters: String,
    places: Vec<Place>,
    word_start: usize,
    name_start: usize,
    /// Whether the word that is being read had a letter outside of ASCII.
    marked: bool,
}

/// Where a word stands in the letters. A name covers the words that it is made of.
#[derive(Clone)]
struct Place {
    start: usize,
    end: usize,
    compound: bool,
    marked: bool,
}

/// Splits a text into folded words.
///
/// Names split at `_`, `-`, humps and digits, and are followed by the whole
/// name as one compound word. Scripts without spaces split into pairs.
pub(crate) fn split(text: &str) -> Words {
    let mut words = Words::default();
    words.read(text);
    words
}

impl Words {
    /// Forgets the words of the last text and splits this one, see [`split`].
    pub(crate) fn read(&mut self, text: &str) -> &Self {
        let text = &whole(text);
        self.letters.clear();
        self.places.clear();
        self.word_start = 0;
        self.name_start = 0;
        self.marked = false;
        let mut previous = Kind::Break;
        let mut ideograph = None;
        let mut rest = text.as_ref();
        loop {
            if rest.starts_with(|c: char| c.is_ascii_lowercase()) {
                if previous == Kind::Digit {
                    self.end_word();
                }
                rest = take_plain(rest, &mut self.letters);
                previous = Kind::Lower;
            }
            let mut chars = rest.chars();
            let Some(c) = chars.next() else {
                break;
            };
            rest = chars.as_str();
            let current = kind(c);
            let next = chars.next().map_or(Kind::Break, kind);
            match current {
                Kind::Break => {
                    let link =
                        matches!(c, '_' | '-') && previous != Kind::Break && next != Kind::Break;
                    self.end_word();
                    if !link {
                        self.end_name();
                    }
                }
                Kind::Ideograph => {
                    let last = ideograph.replace(c);
                    if previous != Kind::Ideograph {
                        self.end_word();
                        self.end_name();
                        if next != Kind::Ideograph {
                            self.letters.push(c);
                        }
                    } else if let Some(last) = last {
                        self.letters.push(last);
                        self.letters.push(c);
                    }
                    self.end_word();
                    self.name_start = self.places.len();
                }
                Kind::Mark => {
                    self.marked = true;
                    continue;
                }
                _ => {
                    let hump = current == Kind::Upper
                        && (previous == Kind::Lower
                            || (previous == Kind::Upper && next == Kind::Lower));
                    if hump || (current == Kind::Digit) != (previous == Kind::Digit) {
                        self.end_word();
                    }
                    self.marked |= !c.is_ascii();
                    fold(c, &mut self.letters);
                }
            }
            previous = current;
        }
        self.end_word();
        self.end_name();
        self
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = Word<'_>> {
        self.places.iter().map(|place| Word {
            text: &self.letters[place.start..place.end],
            compound: place.compound,
            marked: place.marked,
        })
    }

    /// Whether the text is a name of several words.
    pub(crate) fn has_several(&self) -> bool {
        self.places.len() > 1
    }

    fn end_word(&mut self) {
        let marked = std::mem::take(&mut self.marked);
        let (start, end) = (self.word_start, self.letters.len());
        if start < end {
            self.places.push(Place {
                start,
                end,
                compound: false,
                marked,
            });
            self.word_start = end;
        }
    }

    fn end_name(&mut self) {
        if self.places.len() > self.name_start + 1 {
            self.places.push(Place {
                start: self.places[self.name_start].start,
                end: self.letters.len(),
                compound: true,
                marked: false,
            });
        }
        self.name_start = self.places.len();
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
    match plural(word) {
        Cow::Borrowed(word) => {
            let word = noun(verb(word));
            let is_long = word.len() > 4;
            Cow::Borrowed(word.strip_suffix('e').filter(|_| is_long).unwrap_or(word))
        }
        ends_in_y => ends_in_y,
    }
}

/// The singular of an English word, so that "queries" is "query".
pub(crate) fn singular(word: &str) -> Cow<'_, str> {
    if word.len() > 3 && word.bytes().all(|b| b.is_ascii_lowercase()) {
        plural(word)
    } else {
        Cow::Borrowed(word)
    }
}

/// The word without its last `count` letters.
fn cut(word: &str, count: usize) -> &str {
    &word[..word.len() - count]
}

fn ends(word: &str, endings: &[&str]) -> bool {
    endings.iter().any(|e| word.ends_with(e))
}

fn plural(word: &str) -> Cow<'_, str> {
    if !word.ends_with('s') {
        Cow::Borrowed(word)
    } else if word.ends_with("ies") && word.len() > 4 {
        Cow::Owned([cut(word, 3), "y"].concat())
    } else if ends(word, &["sses", "xes", "ches", "shes", "zzes"]) {
        Cow::Borrowed(cut(word, 2))
    } else if !ends(word, &["ss", "us", "is"]) {
        Cow::Borrowed(cut(word, 1))
    } else {
        Cow::Borrowed(word)
    }
}

fn verb(word: &str) -> &str {
    let base = ["ing", "ed"].iter().find_map(|ending| {
        let base = word.strip_suffix(ending)?;
        (base.len() >= 3 && base.contains(['a', 'e', 'i', 'o', 'u', 'y'])).then_some(base)
    });
    let Some(base) = base else {
        return word;
    };
    match base.as_bytes() {
        [.., a, b] if a == b && base.len() > 3 && !b"aeiouylsz".contains(a) => cut(base, 1),
        _ => base,
    }
}

fn noun(word: &str) -> &str {
    for (ending, kept) in [
        ("ation", 2),
        ("ition", 2),
        ("ator", 2),
        ("ment", 0),
        ("er", 0),
    ] {
        let least = if ending == "ment" { 3 } else { 4 };
        if word.ends_with(ending) {
            let is_long = word.len() + kept >= ending.len() + least;
            return if is_long {
                cut(word, ending.len() - kept)
            } else {
                word
            };
        }
    }
    word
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

/// The same words as numbers, which compare faster.
const STOP_NUMBERS: [u64; STOP_WORDS.len()] = {
    let mut numbers = [0; STOP_WORDS.len()];
    let mut at = 0;
    while at < numbers.len() {
        numbers[at] = number(STOP_WORDS[at].as_bytes());
        at += 1;
    }
    numbers
};

/// Up to eight letters as one number. The order of numbers is that of the words.
const fn number(letters: &[u8]) -> u64 {
    assert!(letters.len() <= 8);
    let mut number = 0;
    let mut at = 0;
    while at < 8 {
        let letter = if at < letters.len() { letters[at] } else { 0 };
        number = number << 8 | letter as u64;
        at += 1;
    }
    number
}

/// Whether a folded word is one of the stop words.
fn is_stop_word(word: &str) -> bool {
    let letters = word.as_bytes();
    (letters.len() == 1 && word.is_ascii())
        || (letters.len() <= 8 && STOP_NUMBERS.binary_search(&number(letters)).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<String> {
        split(text)
            .iter()
            .map(|w| [if w.compound { "=" } else { "" }, w.text].concat())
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
            ("ÀÅàåĀąẠặ", 'a'),
            ("ÇçĆč", 'c'),
            ("ÐðĎđ", 'd'),
            ("ÈËèëĒěẸệ", 'e'),
            ("Ĝģğ", 'g'),
            ("Ĥħ", 'h'),
            ("ÌÏìïĨıİỈị", 'i'),
            ("Ĵĵ", 'j'),
            ("Ķĸ", 'k'),
            ("Ĺł", 'l'),
            ("ÑñŃŋ", 'n'),
            ("ÒÖØòöøŌőƠơỌợ", 'o'),
            ("Ŕř", 'r'),
            ("ŚšşȘș", 's'),
            ("ŢŧȚț", 't'),
            ("ÙÜùüŨųƯưỤự", 'u'),
            ("Ŵŵ", 'w'),
            ("ÝýÿŶŸỲỹ", 'y'),
            ("Źž", 'z'),
            ("Άά", 'α'),
            ("Έέ", 'ε'),
            ("Ήή", 'η'),
            ("ΊΪίϊΐ", 'ι'),
            ("Όό", 'ο'),
            ("ΎΫύϋΰ", 'υ'),
            ("Ώώ", 'ω'),
            ("ЀЁѐё", 'е'),
            ("ЙЍйѝ", 'и'),
            ("Її", 'і'),
            ("Ўў", 'у'),
            ("Ѓѓ", 'г'),
            ("Ќќ", 'к'),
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
        assert_eq!(compact("Привет Γεια"), "приветγεια");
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
        // Thai, Lao, Khmer and Burmese. Vowels and tone marks count like letters.
        assert_eq!(words("ส่งเมล"), ["ส่", "่ง", "งเ", "เม", "มล"]);
        assert_eq!(
            words("อากาศ ก PDF๒"),
            ["อา", "าก", "กา", "าศ", "ก", "pdf", "๒", "=pdf๒"]
        );
        assert_eq!(words("ຂໍຮູບ"), ["ຂໍ", "ໍຮ", "ຮູ", "ູບ"]);
        assert_eq!(words("ក្រុង។ធាតុ"), ["ក្", "្រ", "រុ", "ុង", "ធា", "ាត", "តុ"]);
        assert_eq!(words("ရာသီ။ဥတု"), ["ရာ", "ာသ", "သီ", "ဥတ", "တု"]);
    }

    #[test]
    fn a_letter_and_its_mark_may_come_apart() {
        // One sign for a letter with its mark, and one for each of the two: NFC and NFD in Unicode.
        for (whole, parts) in [
            ("ぎんこう", "き\u{3099}んこう"),
            (
                "ゔ ヴ ヷ ヺ ゞ",
                "う\u{3099} ウ\u{3099} ワ\u{3099} ヲ\u{3099} ゝ\u{3099}",
            ),
            ("ポスト ぱ", "ホ\u{309A}スト は\u{309A}"),
            ("날씨", "\u{1102}\u{1161}\u{11AF}\u{110A}\u{1175}"),
            ("각 힣", "가\u{11A8} \u{1112}\u{1175}\u{11C2}"),
            ("thời tiết", "tho\u{31B}\u{300}i tie\u{302}\u{301}t"),
            ("файл отчёт їжа", "фаи\u{306}л отче\u{308}т і\u{308}жа"),
            ("καιρός προϊόν", "καιρο\u{301}ς προι\u{308}ο\u{301}ν"),
        ] {
            assert_eq!(words(parts), words(whole), "{whole}");
            assert_eq!(compact(parts), compact(whole), "{whole}");
        }
        // Parts that make no letter stay as they are.
        assert_eq!(words("あ\u{3099}い"), ["あ\u{3099}", "\u{3099}い"]);
        assert_eq!(compact("\u{1100}a\u{1161}"), "\u{1100}a\u{1161}");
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
        assert!(STOP_NUMBERS.windows(2).all(|p| p[0] < p[1]));
        assert!(STOP_WORDS.iter().all(|word| is_stop_word(word)));
        assert!(is_stop_word("the") && is_stop_word("a") && !is_stop_word("event"));
    }
}
