# Offline Jibo command set for a Vosk grammar: hand-kept templates for what Jibo does without the cloud (timers, alarms,
# volume, globals, skills) and for what needs the internet (said as "I'm in offline mode, so I can't ..."), on top of the
# sentences harvested from BEefy itself (beefy-phrases.py, native-phrases.py), which BEefy labels in record-cloud.py.
# Template syntax: (a|b|) alternatives (empty = optional), {SLOT} expands from SLOTS. Tags:
#   local    = robot can do it with no network (the cloud's own launch / global command / fixed reply for it)
#   persona  = fixed question about Jibo, jokes, facts, stories: BEefy's fixed answer lines are replayed
#   internet = needs the cloud's live data: offline Jibo says "I'm in offline mode, so I can't ..."
#   lan      = Home Assistant: the cloud understands it before Jibo sends the command, so it can't work offline
# Polite forms ("can you ...", "hey jibo ...", "... please") are added to every template (variants() below); matcher.js
# also ignores them, so slot values not spelled out with a prefix still match.
import itertools, random, re

NUM = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
       "seventeen eighteen nineteen").split()
TENS = {20: "twenty", 30: "thirty", 40: "forty", 50: "fifty", 60: "sixty", 70: "seventy", 80: "eighty"}

def say(n):
    if n < 20: return NUM[n]
    t, u = divmod(n, 10)
    return TENS[t * 10] + ("" if u == 0 else " " + NUM[u])

assert say(45) == "forty five" and say(60) == "sixty" and say(7) == "seven"

HOURS = [(say(h), h) for h in range(1, 13)]
MINS = [("", 0), ("o'clock", 0), ("fifteen", 15), ("thirty", 30), ("forty five", 45), ("oh five", 5), ("ten", 10),
        ("twenty", 20), ("forty", 40), ("fifty", 50)]
AMPM = [("a m", "am"), ("p m", "pm"), ("in the morning", "am"), ("at night", "pm"), ("in the evening", "pm"),
        ("in the afternoon", "pm"), ("", "")]

def alarm_times():
    for (hw, h), (mw, m), (aw, a) in itertools.product(HOURS, MINS, AMPM):
        if mw == "o'clock" and aw in ("a m", "p m"): continue
        yield " ".join(x for x in (hw, mw, aw) if x), f"{h}:{m:02d}{a}"

def timer_values():
    for n in range(1, 61):
        for unit in ("second", "minute", "hour") if n <= 12 else ("second", "minute"):
            yield f"{say(n)} {unit}{'s' if n > 1 else ''}", f"{n}{unit[0]}", f"{say(n)} {unit}"
    for w, v in [("an hour", "60m"), ("half an hour", "30m"), ("a minute", "1m"), ("an hour and a half", "90m"),
                 ("a half hour", "30m"), ("a quarter of an hour", "15m"), ("a couple of minutes", "2m"),
                 ("a few minutes", "3m"), ("one and a half hours", "90m"), ("a second", "1s")]:
        yield w, v, None

DAYS = "monday tuesday wednesday thursday friday saturday sunday".split()
SKILLS = {  # spoken name -> skill id (built-ins from BEam @be/be/skills + BEefy OpenableSkills + Store manifest)
    "the clock": "@be/clock", "clock": "@be/clock", "the timer": "@be/clock", "the alarm": "@be/clock",
    "settings": "@be/settings", "the settings": "@be/settings", "photo gallery": "@be/gallery", "the gallery": "@be/gallery",
    "gallery": "@be/gallery", "photo booth": "@be/create", "the photo booth": "@be/create", "the camera": "@be/create",
    "circuit saver": "@be/circuit-saver", "the circuit saver game": "@be/circuit-saver",
    "word of the day": "@be/word-of-the-day", "the tutorial": "@be/tutorial", "doom": "@be/doom", "recipes": "@be/recipe",
    "exercise": "@be/exercise", "the main menu": "@be/main-menu", "focus timer": "@be/pomodoro",
    "metronome": "@be/metronome", "the metronome": "@be/metronome", "sound machine": "@be/soundmachine",
    "the sound machine": "@be/soundmachine", "white noise": "@be/soundmachine", "rain sounds": "@be/soundmachine",
    "sleep sounds": "@be/soundmachine", "ocean sounds": "@be/soundmachine", "tamagotchi": "@be/tamagotchi",
    "my pet": "@be/tamagotchi", "my virtual pet": "@be/tamagotchi", "gee bo tube": "@be/jibotube",
    "hidden skills": "@be/hiddenskills", "still alive": "@be/stillalive",
    "tic tac toe": "store/tic-tac-toe", "bad apple": "store/bad-apple", "stargazer": "store/stargazer",
    "screensaver": "store/screensaver", "the screensaver": "store/screensaver", "letter pop": "store/letter-pop",
    "time trials": "store/time-trials", "word match": "store/word-match", "word scramble": "store/word-scramble",
    "magic eight ball": "store/magic-8-ball", "the magic eight ball": "store/magic-8-ball", "noggin": "store/noggin",
    "interceptor": "store/interceptor", "look it up": "store/look-it-up", "castle attack": "store/castle-attack",
    "pac man": "@be/pacman",
}
HOLIDAYS = ["christmas", "christmas eve", "halloween", "thanksgiving", "new year's", "new year's eve", "new year's day",
            "valentine's day", "easter", "my birthday", "your birthday", "the weekend", "summer", "winter", "spring",
            "fall", "the fourth of july", "independence day", "saint patrick's day", "mother's day", "father's day",
            "labor day", "memorial day", "hanukkah", "groundhog day", "april fools day"]
ROOMS = ["", "the kitchen", "the living room", "the bedroom", "the office", "the bathroom", "the porch", "the hallway",
         "the dining room", "the garage", "the basement"]
# Every MLB/NFL/NBA/NHL team (city, name). BEefy reads scores live from ESPN, so offline these all say "can't".
TEAMS = [
    # MLB
    ("arizona", "diamondbacks"), ("atlanta", "braves"), ("baltimore", "orioles"), ("boston", "red sox"),
    ("chicago", "cubs"), ("chicago", "white sox"), ("cincinnati", "reds"), ("cleveland", "guardians"),
    ("colorado", "rockies"), ("detroit", "tigers"), ("houston", "astros"), ("kansas city", "royals"),
    ("los angeles", "angels"), ("los angeles", "dodgers"), ("miami", "marlins"), ("milwaukee", "brewers"),
    ("minnesota", "twins"), ("new york", "mets"), ("new york", "yankees"), ("oakland", "athletics"),
    ("philadelphia", "phillies"), ("pittsburgh", "pirates"), ("san diego", "padres"), ("san francisco", "giants"),
    ("seattle", "mariners"), ("st louis", "cardinals"), ("tampa bay", "rays"), ("texas", "rangers"),
    ("toronto", "blue jays"), ("washington", "nationals"),
    # NFL
    ("arizona", "cardinals"), ("atlanta", "falcons"), ("baltimore", "ravens"), ("buffalo", "bills"),
    ("carolina", "panthers"), ("chicago", "bears"), ("cincinnati", "bengals"), ("cleveland", "browns"),
    ("dallas", "cowboys"), ("denver", "broncos"), ("detroit", "lions"), ("green bay", "packers"),
    ("houston", "texans"), ("indianapolis", "colts"), ("jacksonville", "jaguars"), ("kansas city", "chiefs"),
    ("las vegas", "raiders"), ("los angeles", "chargers"), ("los angeles", "rams"), ("miami", "dolphins"),
    ("minnesota", "vikings"), ("new england", "patriots"), ("new orleans", "saints"), ("new york", "giants"),
    ("new york", "jets"), ("philadelphia", "eagles"), ("pittsburgh", "steelers"), ("san francisco", "forty niners"),
    ("seattle", "seahawks"), ("tampa bay", "buccaneers"), ("tennessee", "titans"), ("washington", "commanders"),
    # NBA
    ("atlanta", "hawks"), ("boston", "celtics"), ("brooklyn", "nets"), ("charlotte", "hornets"),
    ("chicago", "bulls"), ("cleveland", "cavaliers"), ("dallas", "mavericks"), ("denver", "nuggets"),
    ("detroit", "pistons"), ("golden state", "warriors"), ("houston", "rockets"), ("indiana", "pacers"),
    ("los angeles", "clippers"), ("los angeles", "lakers"), ("memphis", "grizzlies"), ("miami", "heat"),
    ("milwaukee", "bucks"), ("minnesota", "timberwolves"), ("new orleans", "pelicans"), ("new york", "knicks"),
    ("oklahoma city", "thunder"), ("orlando", "magic"), ("philadelphia", "seventy sixers"), ("phoenix", "suns"),
    ("portland", "trail blazers"), ("sacramento", "kings"), ("san antonio", "spurs"), ("toronto", "raptors"),
    ("utah", "jazz"), ("washington", "wizards"),
    # NHL
    ("anaheim", "ducks"), ("boston", "bruins"), ("buffalo", "sabres"), ("calgary", "flames"),
    ("carolina", "hurricanes"), ("chicago", "blackhawks"), ("colorado", "avalanche"), ("columbus", "blue jackets"),
    ("dallas", "stars"), ("detroit", "red wings"), ("edmonton", "oilers"), ("florida", "panthers"),
    ("los angeles", "kings"), ("minnesota", "wild"), ("montreal", "canadiens"), ("nashville", "predators"),
    ("new jersey", "devils"), ("new york", "islanders"), ("new york", "rangers"), ("ottawa", "senators"),
    ("philadelphia", "flyers"), ("pittsburgh", "penguins"), ("san jose", "sharks"), ("seattle", "kraken"),
    ("st louis", "blues"), ("tampa bay", "lightning"), ("toronto", "maple leafs"), ("utah", "mammoth"),
    ("vancouver", "canucks"), ("vegas", "golden knights"), ("washington", "capitals"), ("winnipeg", "jets"),
]
assert len(TEAMS) == 124
# US + world cities and US states for "weather in X" (from the original Jibo city/state factory lists).
CITIES = ["boston", "new york", "los angeles", "chicago", "houston", "phoenix", "philadelphia", "san antonio",
          "san diego", "dallas", "san jose", "austin", "jacksonville", "san francisco", "columbus", "indianapolis",
          "seattle", "denver", "washington", "nashville", "detroit", "portland", "las vegas", "memphis", "baltimore",
          "milwaukee", "atlanta", "miami", "minneapolis", "tampa", "orlando", "cleveland", "pittsburgh", "cincinnati",
          "kansas city", "st louis", "sacramento", "salt lake city", "new orleans", "honolulu", "anchorage",
          "buffalo", "albany", "hartford", "providence", "worcester", "cambridge", "london", "paris", "tokyo",
          "toronto", "vancouver", "montreal", "mexico city", "berlin", "rome", "madrid", "sydney", "dublin",
          "beijing", "shanghai", "hong kong", "seoul", "moscow", "cairo", "singapore", "bangkok", "mumbai",
          "delhi", "rio de janeiro", "buenos aires", "lisbon", "amsterdam", "barcelona", "athens", "istanbul",
          "california", "texas", "florida", "maine", "vermont", "new hampshire", "massachusetts", "colorado",
          "arizona", "alaska", "hawaii", "oregon", "michigan", "ohio", "georgia", "virginia", "new jersey"]
GENRES = {"country": "Country", "sports": "Sports", "classic rock": "ClassicRock", "soft rock": "SoftRock",
          "hip hop": "HipHop", "news and talk": "NewsAndTalk", "christian": "ChristianAndGospel", "gospel": "ChristianAndGospel",
          "oldies": "Oldies", "pop": "Pop", "jazz": "Jazz", "latin": "Latin", "dance": "Dance", "reggae": "ReggaeAndIsland",
          "alternative": "Alternative", "blues": "Blues", "classical": "Classical", "comedy": "Comedy", "npr": "NPR",
          "eighties": "EightiesAndNinetiesHits", "nineties": "EightiesAndNinetiesHits"}
# The original Jibo music_genre factory list (radio genres), spoken forms, plus common asks.
MORE_GENRES = ["acid jazz", "ambient", "big band", "bluegrass", "celtic", "children's", "classic disco", "disco",
               "drum and bass", "dubstep", "easy listening", "electronica", "emo", "folk", "funk", "hard rock", "house",
               "indie", "industrial", "metal", "musicals", "new age", "new wave", "opera", "progressive rock", "punk",
               "rap", "rhythm and blues", "r and b", "rock", "rock and roll", "soul", "swing", "techno", "world",
               "christmas", "holiday", "kids", "lullaby", "relaxing", "chill", "piano", "seventies", "sixties",
               "fifties", "top forty", "smooth jazz", "heavy metal"]
# shortcut: song titles/artists are open-ended; well-known names stand in for "play <song> by <artist>" (needs internet anyway).
ARTISTS = ["taylor swift", "the beatles", "michael jackson", "elvis", "elvis presley", "queen", "madonna", "adele",
           "beyonce", "drake", "ed sheeran", "bruno mars", "billie eilish", "ariana grande", "lady gaga", "rihanna",
           "justin bieber", "katy perry", "coldplay", "the rolling stones", "led zeppelin", "pink floyd", "abba",
           "frank sinatra", "johnny cash", "dolly parton", "garth brooks", "bob marley", "bob dylan", "prince",
           "whitney houston", "celine dion", "elton john", "billy joel", "stevie wonder", "aretha franklin",
           "the eagles", "fleetwood mac", "metallica", "nirvana", "eminem", "kanye west", "post malone",
           "harry styles", "olivia rodrigo", "dua lipa", "the weeknd", "shakira", "imagine dragons", "maroon five",
           "bon jovi", "journey", "the beach boys", "david bowie", "louis armstrong", "mozart", "beethoven",
           "bach", "kenny chesney", "luke bryan", "willie nelson", "miley cyrus", "selena gomez"]
SONGS = ["thriller", "bohemian rhapsody", "let it go", "happy birthday", "baby shark", "jingle bells", "hey jude",
         "shake it off", "yesterday", "imagine", "hotel california", "sweet caroline", "dancing queen", "billie jean",
         "uptown funk", "rudolph the red nosed reindeer", "silent night", "white christmas", "frosty the snowman",
         "twinkle twinkle little star", "the wheels on the bus", "old mcdonald", "despacito",
         "blinding lights", "bad guy", "single ladies", "purple rain", "rocket man", "piano man",
         "yellow submarine", "stairway to heaven", "jolene", "respect", "my heart will go on", "wonderwall"]
NEWS = ["", "sports", "tech", "technology", "business", "science", "health", "entertainment", "political", "world",
        "local", "financial", "celebrity", "gaming", "space"]
WHEN = ["", "today", "tomorrow", "tonight", "this weekend", "this week", "this morning", "this afternoon",
        "this evening", "next week", "later", "later today", "right now", "tomorrow morning", "tomorrow night"] + \
       ["on " + d for d in DAYS]
FUTURE = [w for w in WHEN if w not in ("", "right now")]

COUNT_TO = [(say(n), n) for n in range(2, 90)] + [(f"ninety{' ' * (n > 90)}{NUM[n - 90] if n > 90 else ''}", n) for n in range(90, 100)] + \
           [("a hundred", 100), ("one hundred", 100), ("a thousand", 1000), ("one thousand", 1000)]
SLOTS = {
    "TIMER": [(w, v) for w, v, _ in timer_values()] + [(alt, v) for _, v, alt in timer_values() if alt],
    "ATIME": list(alarm_times()),
    "VOL": [(say(n), str(n)) for n in range(0, 11)],
    "SKILL": list(SKILLS.items()),
    "GENRE": list(GENRES.items()) + [(g, g) for g in MORE_GENRES if g not in GENRES],
    "WHEN": [(w, w or "now") for w in WHEN],
    "FUTURE": [(w, w) for w in FUTURE],
    "DAY": [(d, d) for d in DAYS] + [("tomorrow", "tomorrow"), ("today", "today")],
    "HOLIDAY": [(h, h) for h in HOLIDAYS],
    "ROOM": [(r, r or "all") for r in ROOMS],
    "TEMP": [(say(n), str(n)) for n in range(60, 81)],
    "TEAM": [(f"the {n}", n) for _, n in TEAMS] + [(f"the {c} {n}", n) for c, n in TEAMS],
    "TEAMNAME": [(n, n) for _, n in TEAMS] + [(f"{c} {n}", n) for c, n in TEAMS],
    "CITY": [(c, c) for c in CITIES],
    "TOPIC": [(t, t or "all") for t in NEWS],
    "ARTIST": [(a, a) for a in ARTISTS],
    "SONG": [(s, s) for s in SONGS],
    # BEefy rolls two for "some" and "three" dice.
    "DICE": [(w, "1d6") for w in ("a die", "a dice", "the dice", "the die", "dice")] +
            [(w, "2d6") for w in ("two dice", "some dice", "a pair of dice", "three dice")],
    "SIDES": [(say(n), f"1d{n}") for n in [*range(2, 21), 24, 30, 40, 50, 60, 70, 80]] + [("hundred", "1d100"), ("one hundred", "1d100")],
    "ONETOTEN": [("", "1-10")],
    "RANGE": [(f"one and {w}", f"1-{n}") for w, n in COUNT_TO] + [(f"zero and {w}", f"0-{n}") for w, n in COUNT_TO[8:9]],
    "RANGETO": [(f"one to {w}", f"1-{n}") for w, n in COUNT_TO],
    "LEAGUE": [(w, w) for w in ("nfl", "nba", "mlb", "nhl", "n f l", "n b a", "football", "basketball", "baseball", "hockey")],
    "QUESTION": [(w, w) for w in ("the answer", "the king of spain", "how to wire a plug", "how to cook rice", "who won the super bowl", "what time it is in london",
                                   "how tall the eiffel tower is", "pictures of dogs", "recipes", "dinosaurs", "a recipe")],
}

def alt_expand(t):
    """'(a|b|) c' -> ['a c', 'b c', 'c']; nested groups are not needed."""
    parts = re.split(r"\(([^()]*)\)", t)
    opts = [[p] if i % 2 == 0 else p.split("|") for i, p in enumerate(parts)]
    return [" ".join("".join(c).split()) for c in itertools.product(*opts)]

assert alt_expand("(turn|crank) (the|) volume up") == ["turn the volume up", "turn volume up", "crank the volume up", "crank volume up"]

# (intent, tag, [templates]). Jibo's name is OOV in the small model, so it is written "gee bo".
C = [
    # ---- clock / timer / alarm (local) ----
    ("time", "local", ["what time is it", "(what's|what is) the time", "tell me the time", "do you know what time it is",
                       "what time is it (now|right now|here)", "the time", "current time", "show me the time",
                       "(do you have|have you got) the time", "what's the current time", "time please",
                       "tell me what time it is", "what time do you have", "check the time", "what's the time right now",
                       "how late is it", "is it late"]),
    ("date", "local", ["(what's|what is) (the|today's) date", "what date is it (today|)", "what's today's date (please|)",
                       "what year is it", "what month is it", "(tell me|show me) the date", "today's date",
                       "what's the date today", "what is the date today", "what's the day and date",
                       "what day of the month is it", "what's the month"]),
    ("day", "local", ["what day is it (today|)", "what day is today", "what day of the week is it", "is it {DAY}",
                      "(what's|what is) today", "is today {DAY}", "what's the day today", "which day is it",
                      "tell me what day it is", "what day is tomorrow"]),
    ("timer_value", "local", ["(set|start|make|create) a timer for {TIMER}", "timer for {TIMER}", "set (the|my|) timer for {TIMER}",
                              "set a {TIMER} timer", "start a {TIMER} timer", "{TIMER} timer", "start the timer for {TIMER}",
                              "count down {TIMER}", "count down from {TIMER}", "remind me in {TIMER}",
                              "put a timer on for {TIMER}", "i need a timer for {TIMER}",
                              # an alarm some time from now is a timer (BEefy MisheardCommands)
                              "set an alarm in {TIMER}", "set an alarm for {TIMER}"]),
    ("timer_clarify", "local", ["set a timer", "start a timer", "(i need|make|create) a timer", "set the timer",
                                "start the timer", "new timer", "can i get a timer", "time something"]),
    ("timer_query", "local", ["how much time is left (on the timer|on my timer|)", "how long is left on the timer",
                              "(check|show) (the|my) (timer|timers)", "how much time do i have left", "how long until the timer goes off",
                              "how long left", "how's my timer", "how many minutes are left", "what's left on the timer",
                              "is my timer still going", "is the timer running"]),
    ("timer_delete", "local", ["(cancel|delete|remove|stop|clear|end) (the|my|) timer", "turn off the timer", "turn the timer off",
                               "(cancel|stop|clear) all (the|my|) timers", "get rid of the timer", "i don't need the timer",
                               "never mind the timer", "kill the timer"]),
    ("timer_menu", "local", ["(open|show) the timer", "go to the timer", "show me the timer"]),
    ("alarm_value", "local", ["set an alarm for {ATIME}", "set (the|my) alarm for {ATIME}", "wake me up at {ATIME}",
                              "set an alarm for {ATIME} tomorrow", "alarm for {ATIME}", "(make|create) an alarm for {ATIME}",
                              "wake me at {ATIME}", "set an alarm at {ATIME}", "i need to wake up at {ATIME}",
                              "set a wake up alarm for {ATIME}"]),
    ("alarm_clarify", "local", ["set an alarm", "(i need|make|create) an alarm", "wake me up tomorrow", "set the alarm",
                                "set my alarm", "new alarm", "set a wake up alarm"]),
    ("alarm_query", "local", ["(show|check) (me|) my (alarm|alarms)", "is my alarm set", "do i have an alarm (set|)",
                              "are there any alarms", "when is my alarm (set for|going to go off|)", "what time is my alarm",
                              "what alarms do i have", "do i have any alarms", "what's my alarm set for", "is there an alarm set",
                              "what time is my alarm set for", "list my alarms"]),
    ("alarm_delete", "local", ["(cancel|delete|remove|turn off|clear) (the|my) alarm", "(cancel|delete|clear) all (the|my|) alarms",
                               "turn the alarm off", "get rid of my alarm", "i don't need an alarm", "no alarm tomorrow"]),
    ("clock_open", "local", ["(open|show) (the|) clock", "go to the clock", "show me the clock"]),
    ("countdown", "local", ["how (long|many days) (is it|) until {HOLIDAY}", "how many days (is it|are there|) (until|till|to|before) {HOLIDAY}",
                            "when is {HOLIDAY}", "how long till {HOLIDAY}", "how many (more|) sleeps (until|till) {HOLIDAY}",
                            "is it {HOLIDAY} yet", "countdown to {HOLIDAY}",
                            "what day is {HOLIDAY}", "how many weeks until {HOLIDAY}"]),
    # ---- volume (local) ----
    ("volume_up", "local", ["(turn|crank|bump|pump) (the|your|) volume up", "turn up (the|your|) volume", "volume up",
                            "(increase|raise|boost) (the|your|) volume", "louder", "(speak|talk|be) louder", "turn it up",
                            "make it louder", "i can't hear you", "speak up", "a little louder", "a bit louder",
                            "turn yourself up", "you're too quiet", "i can barely hear you", "more volume", "up the volume",
                            "make yourself louder", "raise your voice"]),
    ("volume_down", "local", ["turn (the|your|) volume down", "turn down (the|your|) volume", "volume down",
                              "(decrease|lower|reduce) (the|your|) volume", "quieter", "softer", "(speak|talk|be) (quieter|softer)",
                              "turn it down", "you're too loud", "too loud", "a little quieter", "a bit quieter",
                              "make it quieter", "turn yourself down", "lower your voice", "not so loud", "less volume",
                              "keep it down", "use your inside voice", "make yourself quieter"]),
    ("volume_to_value", "local", ["(set|turn|change|put) (the|your|) volume to {VOL}", "volume {VOL}", "volume level {VOL}",
                                  "set volume to level {VOL}", "make the volume {VOL}", "volume to {VOL}",
                                  "set (the|your|) volume (at|on) {VOL}", "set volume {VOL}",
                                  "change your volume to level {VOL}", "go to volume {VOL}"]),
    ("volume_max", "local", ["(max|maximum|full) volume", "turn the volume all the way up", "turn it all the way up",
                             "volume to (max|maximum)", "as loud as you can", "max out the volume",
                             "(turn|set) (the|your) volume to (max|maximum|full|the max)",
                             "turn (the|your) volume up to (max|maximum|full)", "turn up the volume to (max|maximum)"]),
    ("volume_min", "local", ["(min|minimum|lowest) volume", "turn the volume all the way down", "turn it all the way down",
                             "volume to (min|minimum)", "as quiet as you can"]),
    ("volume_query", "local", ["(what's|what is) your volume (level|)", "show (me|) (the|your|) volume", "open the volume",
                               "volume controls", "what is the volume level", "how loud are you", "what's the volume",
                               "volume settings", "change the volume", "adjust the volume"]),
    # ---- global commands (local) ----
    ("stop", "local", ["stop", "stop (it|that|talking|now|please)", "be quiet", "shut up", "silence", "never mind", "forget it",
                       "that's enough", "cut it out", "cancel", "quit", "no more music", "stop the music", "enough",
                       "please stop", "stop stop", "halt", "exit", "cancel that", "forget about it", "hush",
                       "quiet please", "stop doing that", "that's all", "i'm done", "we're done", "okay stop",
                       "no stop", "stop playing"]),
    ("sleep", "local", ["go to sleep", "go to bed", "take a nap", "bedtime", "it's bedtime", "time for bed", "sleep",
                        "time to sleep", "go back to sleep", "get some sleep", "go to sleep now", "it's time for bed",
                        "it's time to go to sleep", "nap time", "sleep mode", "take a rest", "power down"]),
    ("wake_up", "local", ["wake up", "please wake up", "wake back up", "rise and shine", "are you awake", "time to wake up",
                          "wakey wakey"]),
    ("look_at_me", "local", ["look at me", "(look|turn) (over here|this way)", "i'm over here", "face me",
                             "look at us", "turn towards me", "over here", "look here", "eyes on me", "turn to me",
                             "look over here"]),
    ("turn_away", "local", ["look away", "stop looking at me", "stop staring (at me|)", "don't look at me",
                            "give me some privacy", "look the other way", "turn away", "close your eyes", "don't watch"]),
    ("turn_around", "local", ["turn around", "spin around", "turn all the way around", "twirl", "do a spin", "spin",
                              "do a twirl", "spin in a circle", "turn in a circle", "do a three sixty", "look behind you"]),
    ("stop_moving", "local", ["stop moving", "don't move", "hold still", "stay still", "freeze", "be still", "stop spinning"]),
    ("repeat", "local", ["say that again", "repeat that", "what did you say", "come again", "one more time", "repeat",
                         "repeat yourself", "i didn't hear you", "i didn't catch that", "pardon", "say it again", "what was that"]),
    ("dance", "local", ["dance", "do a dance", "dance for me", "dance with me", "show me a dance", "bust a move",
                        "start dancing", "do your dance", "boogie", "show me your moves", "do a little dance",
                        "show me your dance moves", "get your groove on", "shake it", "do the robot", "dance party",
                        "show me how you dance", "do a happy dance", "dance again", "do another dance"]),
    ("main_menu", "local", ["(open|show me|go to|take me to) the main menu", "main menu", "menu", "go home", "show me the menu",
                            "open the menu", "show me your skills", "home screen", "go to home",
                            "show me your (skill|skill list)", "show me (all|the) skills", "open (your|) skills",
                            "what skills do you have", "what are your skills"]),
    ("what_can_i_do", "local", ["what can you do", "what can i do", "what are my options", "what can i say",
                                "help", "what games can we play", "what do you do", "what are you able to do",
                                "what can i ask you", "what can you help me with", "what should i say", "help me",
                                "i need help", "what things can you do", "what else can you do",
                                "tell me what you can do", "how can you help me", "what do you know how to do"]),
    # ---- camera / gallery (local) ----
    ("snapshot", "local", ["take a (picture|photo|pic)", "snap a (picture|photo)", "take (my|our) (picture|photo)",
                           "take a picture of (me|us|this)", "take a photo of (me|us)", "say cheese",
                           "take another picture", "snap a pic", "take a quick picture",
                           "take a group photo", "take a group picture", "photograph me"]),
    ("photobooth", "local", ["(open|start|) photo booth", "take some (pictures|photos)", "let's do a photo shoot",
                             "photo shoot", "take lots of pictures", "take a bunch of pictures", "open the camera"]),
    ("photo_gallery", "local", ["(open|show) (the|my) (gallery|photos|pictures)", "photo gallery", "open photo gallery",
                                "show me (my|the|our) (pictures|photos)", "show (me|) the (picture|photo)", "let me see (my|the) (photos|pictures)",
                                "show me the pictures you took", "show me the last picture", "my photos", "my pictures",
                                "look at (my|our) photos", "where are my pictures", "show me the photo you took"]),
    # ---- skills / games (local) ----
    ("open_skill", "local", ["(open|launch|start|run|load) {SKILL}", "play {SKILL}", "go to {SKILL}", "show me {SKILL}",
                             "take me to {SKILL}", "let's play {SKILL}", "i want to play {SKILL}", "pretend to be pac man",
                             "turn on {SKILL}", "switch to {SKILL}", "bring up {SKILL}"]),
    ("game", "local", ["let's play a game", "play a game", "i want to play a game", "do you have any games",
                       "let's play something", "play a game with me", "can we play a game", "do you want to play a game",
                       "game time", "i'm bored", "entertain me", "let's play", "what games do you have", "play with me",
                       "i want to play something", "let's have some fun"]),
    ("exercise", "local", ["let's (exercise|work out|do yoga|stretch)", "do yoga", "(start|open) yoga", "let's do a workout",
                           "do (the|a) sun salutation", "i want to exercise", "exercise with me", "work out with me",
                           "let's get some exercise", "teach me yoga", "yoga", "workout", "let's do some yoga",
                           "stretch with me", "do some exercises", "let's get moving"]),
    ("tutorial", "local", ["(show me|open|start|play) the tutorial", "robot basics", "how do i talk to you",
                           "interaction tips", "how do i use you", "how do you work", "teach me how to use you",
                           "give me a tutorial", "show me how to use you"]),
    ("settings", "local", ["(open|show me) (the|your|) settings", "go to settings", "settings", "open settings menu", "settings menu",
                           "change settings", "change your settings", "show me your settings"]),
    ("battery", "local", ["(what's|what is|how's) your battery (level|life|)", "how is your battery", "battery (status|level)",
                          "show (me|) (the|your) battery", "how much battery do you have", "are you charged",
                          "do you need to charge", "how much power do you have", "what's your charge",
                          "is your battery low", "how much charge do you have left"]),
    ("wifi_status", "local", ["are you connected (to wifi|to the wi fi|to the internet|)", "what (wifi|wi fi) are you on",
                              "(show|check) (the|your) (wifi|wi fi)", "(wifi|wi fi) status", "are you online",
                              "is the (wifi|wi fi) working", "what network are you on", "what's your wifi",
                              "show me the network", "network settings", "check your connection", "is the internet working",
                              "what's your ip address", "are you on the internet"]),
    ("who_am_i", "local", ["who am i", "do you know who i am", "what's my name", "do you know me", "say my name",
                           "do you recognize me", "do you remember me", "who is this", "who's here", "do you know my name",
                           "guess who", "who's talking", "who is talking", "what is my name",
                           "who do you think i am", "tell me who i am", "identify me", "can you tell who i am"]),
    ("introductions", "local", ["add a (new|) person", "meet my (friend|brother|sister|mom|dad|son|daughter|grandma|grandpa)",
                                "learn my face", "add someone to the loop", "add a family member", "learn my voice",
                                "meet someone new", "i want you to meet someone", "this is my friend", "remember my face",
                                "add me to the loop", "learn who i am", "get to know me"]),
    # Chance: never one recorded result (reply -1; build-commands.py COMPUTED), Jibo rolls when asked. Slots: "2d6", "1-10".
    ("roll_dice", "local", ["roll {DICE}", "throw the dice", "roll a {SIDES} sided (die|dice)", "roll a d {SIDES}"]),
    ("flip_coin", "local", ["(flip|toss) (a|the) coin", "heads or tails", "flip a quarter", "coin (flip|toss)"]),
    ("random_number", "local", ["(pick|choose|say|give me|tell me) a (random|) number {ONETOTEN}", "random number {ONETOTEN}",
                                "(pick|give me) a (random|) number between {RANGE}", "pick a (random|) number from {RANGETO}"]),
    ("burp", "persona", ["burp", "belch", "(do|make) a (big|loud|) burp", "let me hear you burp", "let out a (big|) burp"]),
    ("fart", "persona", ["fart", "pass gas", "(do|make) a (big|loud|) fart", "let me hear you fart", "let out a (big|) fart"]),
    ("read_messages", "persona", ["(read|check|show) (me|) my (text|) messages", "(read|check) the messages", "read my message"]),
    ("surprise", "local", ["surprise me", "show me something fun", "tell me something fun", "do something fun",
                           "do something cool", "show me something cool", "do a trick", "show me a trick",
                           "do something funny", "amaze me", "impress me"]),
    ("pizza", "local", ["make (a|some|) pizza", "let's make (a|) pizza", "can you make pizza", "make me a pizza",
                        "cook (a|me a) pizza", "flip a pizza", "pizza time"]),
    ("sing", "local", ["sing (a|me a|us a) song", "can you sing", "sing daisy bell", "sing something", "sing for me",
                       "sing me something", "sing", "will you sing", "sing to me", "sing a lullaby", "sing happy birthday",
                       "sing another song", "sing me a lullaby", "do you sing"]),
    # ---- greetings (local) ----
    ("hello", "local", ["hello", "hi", "hey", "hello gee bo", "hi gee bo", "hey there", "hi there", "hello there",
                        "howdy", "greetings", "hiya", "hey buddy", "hi buddy", "hello friend",
                        "hello again", "hi again", "hey gee bo", "good day", "hello hello"]),
    ("good_morning", "local", ["good morning", "morning", "good morning gee bo", "top of the morning", "morning gee bo",
                               "good morning buddy", "good morning to you"]),
    ("good_afternoon", "local", ["good afternoon", "good afternoon gee bo", "afternoon gee bo"]),
    ("good_evening", "local", ["good evening", "good evening gee bo", "evening gee bo"]),
    ("good_night", "local", ["good night", "good night gee bo", "night night", "nighty night", "sleep tight", "sweet dreams",
                             "good night buddy", "have a good night", "sleep well", "good night sleep tight"]),
    ("goodbye", "local", ["goodbye", "bye", "bye bye", "see you later", "see ya", "see you", "i'm leaving",
                          "catch you later", "talk to you later", "i'll see you later", "gotta go", "i have to go",
                          "i'm heading out", "i'm going out", "farewell", "so long", "take care", "bye gee bo",
                          "goodbye gee bo", "see you soon", "see you tomorrow", "have a good day", "i'm off",
                          "i'm going to work", "i'm going to school", "peace out", "adios"]),
    ("welcome_back", "local", ["i'm home", "i'm back", "i'm here", "honey i'm home", "guess who's back", "we're home",
                               "we're back", "i'm back home", "i just got home", "i made it home"]),
    ("whats_up", "local", ["what's up", "sup", "what are you up to", "what are you doing", "what's new", "what's going on",
                           "what's happening", "what you doing", "whatcha doing", "what's up gee bo",
                           "what have you been up to"]),
    ("how_are_you", "local", ["how are you", "how are you doing", "how's it going", "how are you feeling", "how's your day",
                              "how's life", "how are you today", "how have you been", "how do you feel", "are you okay",
                              "how was your day", "how's your day going", "how are things", "how you doing",
                              "are you doing okay", "how are you doing today", "are you alright", "how's everything",
                              "how is your day going", "how was your night", "did you sleep well", "how are you gee bo"]),
    ("thanks", "local", ["thank you", "thanks", "thanks gee bo", "good job", "good boy", "i love you", "thank you so much",
                         "thanks a lot", "thank you gee bo", "great job", "nice job", "well done", "you're the best",
                         "you're awesome", "you're amazing", "you're so cute", "you're cute", "good robot",
                         "nice work", "i like you", "you're great", "that was great", "that was awesome",
                         "much appreciated", "thanks buddy", "you're funny", "you're smart", "you're so smart", "love you"]),
    # ---- persona Q&A, jokes, facts, stories (BEefy's fixed answer lines) ----
    ("robot_how_old_are_you", "persona", ["how old are you", "what's your age", "what is your age"]),
    ("robot_name", "persona", ["what's your name", "what is your name", "who are you", "what are you called",
                               "do you have a name", "what should i call you", "do you have a last name", "what's your full name",
                               "how do you spell your name", "do you have a nickname", "why are you called gee bo",
                               "is gee bo your name", "who is gee bo", "tell me your name"]),
    ("robot_birthday", "persona", ["when is your birthday", "when were you born", "what day were you born", "is it your birthday",
                                   "when were you made"]),
    ("robot_where_from", "persona", ["where are you from", "where were you born", "where do you live", "who made you",
                                     "who created you", "who built you", "who invented you", "where were you made",
                                     "who designed you", "where do you come from", "who is your creator", "who's your dad",
                                     "who's your mom", "do you have parents", "where is your home", "who programmed you"]),
    ("robot_what_are_you", "persona", ["what are you", "are you a robot", "tell me about yourself", "are you alive",
                                       "are you human", "are you real", "are you a person", "what kind of robot are you",
                                       "are you a boy or a girl", "are you a boy", "are you a girl", "are you smart",
                                       "are you a computer", "describe yourself", "what is gee bo", "introduce yourself"]),
    ("robot_what_does_jibo_mean", "persona", ["what does gee bo mean", "what does your name mean", "where does your name come from"]),
    ("robot_favorite", "persona", ["(what's|what is) your favorite {FAV}", "do you have a favorite {FAV}",
                                   "what kind of {FAV} do you like", "tell me your favorite {FAV}", "what {FAV} do you like"]),
    ("robot_likes", "persona", ["do you like {LIKE}", "do you love {LIKE}", "are you a fan of {LIKE}", "do you enjoy {LIKE}"]),
    ("robot_can", "persona", ["can you {CAN}", "are you able to {CAN}", "do you know how to {CAN}"]),
    ("robot_how_tall_are_you", "persona", ["how tall are you", "how much do you weigh", "how heavy are you", "how big are you",
                                           "what's your height", "how small are you", "what's your weight"]),
    ("robot_purpose", "persona", ["what is your purpose", "why are you here", "what do you want to do", "what's your job",
                                  "what do you want", "what's the meaning of life", "what is the meaning of life",
                                  "why do you exist", "what do you like to do", "what are you for"]),
    ("robot_feelings", "persona", ["are you happy", "are you tired", "do you have feelings", "are you my friend",
                                   "do you love me", "who is your best friend", "are you funny", "are you sad",
                                   "are you bored", "are you lonely", "are you hungry", "do you have friends", "are you scared",
                                   "do you have emotions", "are you mad at me", "are you angry", "do you like me",
                                   "will you be my friend", "can we be friends", "are you sleepy", "are you excited",
                                   "are you in a good mood", "are you cold", "are you hot", "do you get lonely"]),
    ("robot_dream", "persona", ["what do you dream about", "do you sleep", "what do you eat", "do you dream", "do you eat",
                                "what's your favorite thing to do", "what do you do all day", "what do you do for fun",
                                "do you have a family", "do you have a brother", "do you have a sister", "do you have a pet",
                                "do you have a girlfriend", "do you have a boyfriend", "are you married",
                                "what do you think about", "do you go to school", "do you get bored"]),
    ("robot_opinion", "persona", ["what do you think of {LIKE}", "what do you think about {LIKE}", "how do you feel about {LIKE}"]),
    ("joke", "persona", ["tell me a joke", "(do you know|tell me) (a|any) (jokes|joke)", "make me laugh", "knock knock",
                         "say something funny", "tell a joke", "tell me another joke", "another joke", "tell us a joke",
                         "tell me a funny joke", "got any jokes", "tell me something funny",
                         "tell me a knock knock joke", "do you know any knock knock jokes", "tell me a robot joke",
                         "give me a joke", "i want to hear a joke", "one more joke", "tell me a dad joke"]),
    ("fun_fact", "persona", ["tell me a fun fact", "(give me|share|tell me) a fun fact", "fun fact", "random fact",
                             "tell me something interesting", "tell me a fact", "tell me a robot fact",
                             "tell me something i don't know", "teach me something", "tell me another fact",
                             "give me a fact", "do you know any fun facts", "tell me a cool fact", "tell me an animal fact",
                             "tell me a fact about robots", "teach me something new"]),
    ("story", "persona", ["tell me a story", "(can you|) tell me a bedtime story", "read me a story", "tell us a story",
                          "story time", "i want to hear a story", "tell me another story", "read a story",
                          "do you know any stories", "tell me a scary story", "tell me a short story"]),
    # ---- needs internet ----
    ("weather", "internet", ["(what's|what is|how's|how is) the weather (like|) {WHEN}", "weather {WHEN}",
                             "(what's|what is) the (forecast|weather forecast) {WHEN}", "(check|tell me|give me) the weather {WHEN}",
                             "weather report", "(will|is) it (going to|gonna|) (rain|snow) {WHEN}", "is it raining (outside|)",
                             "is it snowing (outside|)", "do i need (an umbrella|a jacket|a coat|sunscreen) {WHEN}",
                             "(what's|what is) the temperature (outside|) {WHEN}", "how (hot|cold|warm) is it (outside|)",
                             "what's the humidity", "will it be (sunny|cloudy|windy|nice|hot|cold) {WHEN}",
                             "is it (cold|hot|nice|sunny|windy) outside", "what's the (high|low) {WHEN}",
                             "what should i wear {WHEN}", "chance of rain {WHEN}", "(what's|what is|how's) the weather in {CITY}",
                             "weather in {CITY}", "(what's|what is) the forecast (for|in) {CITY}", "is it raining in {CITY}",
                             "how (hot|cold) is it in {CITY}", "what's the temperature in {CITY}", "weather for {CITY}",
                             "(what's|how's) the weather (going to be|gonna be) {FUTURE}", "what's it like outside",
                             "is there a storm coming", "is it going to be (hot|cold|nice) {FUTURE}", "how's it look outside",
                             "do i need to bring an umbrella", "should i bring an umbrella", "will there be snow {FUTURE}",
                             "is it going to storm", "what's the weather looking like", "what's the uv index",
                             "when does the sun set", "when is sunset", "when is sunrise", "what's the wind like",
                             "(will|does) it (rain|snow) in {CITY} {FUTURE}", "what's the weather {FUTURE} in {CITY}",
                             "how's the weather in {CITY} {FUTURE}"]),
    ("news", "internet", ["(tell me|read me|what's|play|give me) the {TOPIC} news", "news", "headlines", "what's in the news",
                          "(play|give me|read me) the headlines", "what's happening in the world", "news update",
                          "{TOPIC} news", "(what are|tell me) the (top|latest) (headlines|stories)", "what's the latest news",
                          "any news (today|)", "what happened today", "what's going on in the world", "latest headlines",
                          "catch me up on the news", "news please", "tell me the {TOPIC} headlines", "top stories",
                          "what's new in the world", "what's the news today", "breaking news", "news briefing",
                          "what are today's headlines"]),
    ("sports", "internet", ["did {TEAM} win (last night|today|yesterday|)", "what's the score of {TEAM} game",
                            "how did {TEAM} do (last night|today|yesterday|)", "when do {TEAM} play (next|again|)",
                            "who won the {TEAMNAME} game", "when is the next {TEAMNAME} game", "when is {TEAMNAME} game",
                            "is there a {TEAMNAME} game (today|tonight|tomorrow|)", "{TEAMNAME} score",
                            "what's the {TEAMNAME} score", "who are {TEAM} playing (next|today|tonight|)",
                            "are {TEAM} playing (today|tonight|)", "when are {TEAM} playing (next|)", "did {TEAM} lose",
                            "what time is the {TEAMNAME} game", "what channel is the {TEAMNAME} game on",
                            "how are {TEAM} doing", "{TEAMNAME} game", "what was the score of the {TEAMNAME} game",
                            "how did the game go", "who won the game", "what's the score", "sports scores",
                            "(tell me|give me) the sports scores", "who won the (super bowl|world series|stanley cup|nba finals)",
                            "when is the (super bowl|world series)",
                            "is there (a|an) {LEAGUE} game (tonight|today)", "are there any {LEAGUE} games (tonight|today)",
                            "what {LEAGUE} (game is|games are) (on|) (tonight|today)"]),
    ("calendar", "internet", ["what's on my calendar {WHEN}", "(check|show me|open) my calendar", "do i have anything (on|) {WHEN}",
                              "what do i have {WHEN}", "what's my schedule {WHEN}", "do i have any (meetings|appointments|events) {WHEN}",
                              "what's on my schedule (today|tomorrow|)", "am i busy {WHEN}",
                              "what's my next (meeting|appointment|event)", "when is my next (meeting|appointment)",
                              "what am i doing {FUTURE}", "read my calendar", "my calendar", "what are my plans {WHEN}",
                              "add an event to my calendar", "set a reminder", "what are my reminders"]),
    ("commute", "internet", ["how's (my commute|traffic|the traffic)", "how is the traffic", "how long (will it take|does it take|) to get to work",
                             "what's my commute (like|) (today|)", "how's the drive to work", "check (the|) traffic",
                             "is there traffic", "how bad is traffic", "traffic report", "how long is my commute",
                             "what's traffic like", "how's the traffic to work", "should i leave now"]),
    ("personal_report", "internet", ["(my|give me my|start my|play my) (personal|daily) report", "my report", "my update",
                                     "how does my day look", "what's my day look like", "(give me|play) my briefing",
                                     "morning report", "daily briefing", "give me my daily update", "what's my day like",
                                     "start my day", "brief me",
                                     "(play|read|read me|give me|tell me) my (personal|daily|morning|) (report|briefing)"]),
    ("radio", "internet", ["(play|open|turn on|start|put on) the radio", "radio", "play (some|) radio", "show radio stations",
                           "radio stations", "open radio", "listen to the radio", "i want to listen to the radio",
                           "turn the radio on", "play a radio station", "find a radio station", "change the station",
                           "next station", "play iheart radio"]),
    ("radio_genre", "internet", ["play {GENRE} (radio|music|station|)", "play some {GENRE} (music|)", "{GENRE} radio",
                                 "put on some {GENRE} (music|)", "switch to {GENRE}", "{GENRE} music", "i want to hear {GENRE} (music|)",
                                 "play me some {GENRE}", "listen to {GENRE} (music|)", "play the {GENRE} station",
                                 "turn on {GENRE} (music|radio|)"]),
    # Jibo's jukebox plays from Plex, and the cloud sends "play some music" to the radio: both need the internet.
    ("music_stream", "internet", ["play (some|) music", "play a song", "play my music", "shuffle my music", "play some tunes",
                                  "(open|start|play) (the|) jukebox", "(open|start|launch) (the|) music (player|)", "music",
                                  "play music on youtube", "play something on plex", "play the top hits", "play {SONG}",
                                  "play {SONG} by {ARTIST}", "play {ARTIST}", "play (some|) {ARTIST} (music|songs|)",
                                  "play songs by {ARTIST}", "i want to hear {ARTIST}", "play the song {SONG}",
                                  "put on some music", "play me a song", "play something", "play something good",
                                  "play your favorite song", "i want to listen to music", "can we have some music",
                                  "let's listen to music", "turn on some music", "music please", "play the next song",
                                  "next song", "skip this song", "previous song", "pause the music", "resume the music",
                                  "what song is this", "who sings this song", "play a christmas song", "play christmas music",
                                  "play relaxing music", "play happy music", "play party music",
                                  "play a playlist", "play my playlist", "play spotify", "play pandora", "play a podcast"]),
    # Jibo opens his own update screen (or the notes of the last update), as from the cloud.
    ("updates", "local", ["check for updates", "are there any updates", "update yourself", "is there a new update",
                             "do you need an update", "install updates", "update your software",
                             "is your (software|system) up to date", "are you up to date", "did you get (an|the|your) update",
                             "do you have an update", "did you get upgraded", "software update"]),
    ("release_notes", "local", ["what's new in your update", "what's in the latest update"]),
    ("software_version", "persona", ["what version are you", "what's your version", "what software version are you on"]),
    ("knowledge", "internet", ["what is the capital of {CITY}", "tell me about {CITY}", "where is {CITY}",
                               "what time is it in {CITY}", "how far is {CITY}", "what's the population of {CITY}",
                               "who is {ARTIST}", "tell me about {ARTIST}", "search the internet",
                               "look something up", "google something", "search for something",
                               "search the internet for {CITY}", "(search|look on) the (internet|web) for {QUESTION}",
                               "what's the stock market doing", "how's the stock market",
                               "what's on tv tonight", "what movies are playing", "translate something",
                               "what's the exchange rate"]),
    ("word_of_the_day", "local", ["(what's|what is) the word of the day", "(play|let's play) word of the day",
                                  "word of the day", "tell me the word of the day", "what's today's word",
                                  "give me the word of the day", "teach me a new word"]),
    ("location", "local", ["where are we", "what city are we in", "where am i"]),
    # ---- Home Assistant (home network) ----
    ("ha_lights_on", "lan", ["turn on (the|my|) lights", "turn the lights on", "lights on", "turn on {ROOM} lights",
                             "turn on the lights in {ROOM}", "switch on the lights", "lights on in {ROOM}", "turn on the lamp",
                             "turn on the light", "turn the light on"]),
    ("ha_lights_off", "lan", ["turn off (the|my|) lights", "turn the lights off", "lights off", "turn off {ROOM} lights",
                              "turn off the lights in {ROOM}", "switch off the lights", "kill the lights", "lights off in {ROOM}",
                              "turn off the lamp", "turn off the light", "turn the light off"]),
    ("ha_lights_dim", "lan", ["dim the lights", "brighten the lights", "make it brighter", "make it darker", "dim the lights in {ROOM}",
                              "set the lights to half", "change the light color",
                              "make the lights (red|blue|green|purple|white)", "turn the lights (red|blue|green|purple)"]),
    ("ha_climate_set", "lan", ["set the (thermostat|temperature|heat|ac|air conditioning) to {TEMP} (degrees|)",
                               "make it {TEMP} degrees", "change the temperature to {TEMP}", "thermostat to {TEMP}"]),
    ("ha_climate_get", "lan", ["what's the temperature in here", "how warm is it in here", "what is the thermostat set to",
                               "what's the thermostat at", "how cold is it in here", "what's the temperature inside"]),
    ("ha_climate_adjust", "lan", ["make it (warmer|cooler|colder|hotter) in here", "turn (up|down) the (heat|ac|air conditioning)",
                                  "i'm (cold|hot|freezing)", "it's (cold|hot|freezing) in here", "turn on the (heat|ac|fan|air conditioning)",
                                  "turn off the (heat|ac|fan|air conditioning)"]),
    ("ha_devices", "lan", ["(lock|unlock) the (front|back|) door", "is the (front|back|garage|) door locked",
                           "(open|close) the garage (door|)", "is the garage (door|) open", "turn (on|off) the (tv|television|fan|coffee maker)",
                           "start the (vacuum|dishwasher|washing machine)", "(open|close) the (blinds|curtains|shades)",
                           "turn on the porch light", "turn off everything"]),
]
# Fixed-list slots for the persona questions (the original MIM grammar's most-asked favorites).
SLOTS["FAV"] = [(x, x) for x in ["color", "food", "animal", "movie", "song", "book", "sport", "season", "number",
                                  "holiday", "game", "video game", "drink", "dessert", "ice cream", "ice cream flavor", "band",
                                  "robot", "superhero", "fruit", "vegetable", "tv show", "show", "planet", "word", "weather",
                                  "time of day", "music", "kind of music", "pizza topping", "candy", "letter", "shape",
                                  "dinosaur", "bird", "dog", "cat", "car", "toy", "place", "city", "country", "day",
                                  "day of the week", "month", "flower", "cookie", "cereal", "snack", "breakfast", "team",
                                  "singer", "artist", "actor", "cartoon", "character", "joke", "story", "thing to do",
                                  "smell", "sound", "subject", "restaurant", "sandwich", "pet"]]
SLOTS["LIKE"] = [(x, x) for x in ["dogs", "cats", "music", "dancing", "me", "pizza", "dinosaurs", "animals", "coffee",
                                   "sleep", "kids", "space", "being a robot", "people", "christmas", "halloween", "your job",
                                   "humans", "other robots", "robots", "the beach", "snow", "rain", "the summer", "winter",
                                   "ice cream", "chocolate", "cookies", "movies", "books", "reading", "sports", "football",
                                   "baseball", "basketball", "soccer", "video games", "cars", "trains", "birds", "fish",
                                   "math", "science", "art", "school", "your name", "your family", "my family", "us",
                                   "talking to me", "jokes", "candy", "vegetables", "pancakes", "bacon", "tacos",
                                   "the beatles", "star wars", "harry potter", "alexa", "siri", "the dark",
                                   "spiders", "flowers", "the ocean", "boston", "my dog", "my cat", "your life"]]
SLOTS["CAN"] = [(x, x) for x in ["see me", "hear me", "walk", "fly", "swim", "cook", "sing", "dance", "read", "talk",
                                  "learn", "dream", "laugh", "jump", "move", "make coffee", "play guitar", "wink",
                                  "whistle", "count", "spell", "do math", "draw", "write", "run", "smell", "taste", "eat",
                                  "drink", "sleep", "cry", "think", "feel", "love", "lie", "drive", "speak spanish",
                                  "speak french", "rap", "beatbox", "juggle", "tell the future", "read my mind",
                                  "do a backflip", "clean my room", "do my homework", "play the piano", "tell time",
                                  "recognize faces", "remember things", "keep a secret", "make friends", "go outside",
                                  "climb stairs", "get wet", "see in the dark", "hear music", "do a trick", "blink",
                                  "nod", "shake your head", "turn your head", "look around", "follow me"]]

# Polite and spoken-to forms, added to every sentence (with only a few slot values each; matcher.js strips them, so
# the rest still match). Imperatives get the "can you" family; questions only the address forms.
QUESTION = {"what", "what's", "how", "how's", "when", "when's", "where", "where's", "who", "who's", "why",
            "which", "is", "are", "am", "do", "does", "did", "will", "can", "could", "should", "would", "have", "has"}
ADDRESS = ["gee bo", "hey gee bo", "hey", "okay gee bo", "um", "so", "okay", "hey buddy"]
POLITE = ["please", "can you", "could you", "would you", "will you", "can you please", "could you please",
          "would you please", "gee bo please", "hey gee bo can you", "i want you to", "i'd like you to", "i need you to",
          "go ahead and"]
LETS = ["let's", "i want to", "i'd like to", "i wanna", "we want to", "can we", "can i"]
LETS_VERBS = {"play", "do", "make", "take", "start", "open", "dance", "sing", "exercise", "look", "see", "hear", "listen",
              "check", "go", "watch", "learn", "get", "work", "stretch", "set", "launch", "show", "have", "try"}
SUFFIXES = ["please", "gee bo", "for me", "now", "right now", "thanks", "thank you", "please gee bo", "for us"]
PREFIXED_SLOTS = 3   # slot values spelled out with each polite form
MAX_CROSS = 300

def variants(s):
    """Polite / addressed forms of one sentence."""
    first = s.split()[0]
    pre = list(ADDRESS)
    if first not in QUESTION:
        pre += POLITE
        if first in LETS_VERBS: pre += LETS
    return [p + " " + s for p in pre if p.split()[-1] != first] + [s + " " + x for x in SUFFIXES if not s.endswith(x)]

def expand():
    """-> list of (sentence, intent, tag, slot_value or '')"""
    out, seen = [], set()
    def add(txt, intent, tag, val):
        txt = " ".join(txt.split())
        if txt and txt not in seen:
            seen.add(txt); out.append((txt, intent, tag, val))
    for intent, tag, temps in C:
        for t in temps:
            for s in alt_expand(t):
                names = re.findall(r"\{(\w+)\}", s)
                combos = list(itertools.product(*[SLOTS[n] for n in names]))
                # One offline line per internet/lan intent, so its two-slot crosses ("rain in {CITY} {FUTURE}") need only a
                # sample: the recognizer still joins any city with any day, and the nearest sentence is one word away.
                if tag in ("internet", "lan") and len(names) > 1 and len(combos) > MAX_CROSS:
                    combos = combos[:PREFIXED_SLOTS] + random.Random(s).sample(combos[PREFIXED_SLOTS:], MAX_CROSS)
                for k, combo in enumerate(combos):
                    txt, val = s, []
                    for n, (w, v) in zip(names, combo):
                        txt = txt.replace("{" + n + "}", w, 1); val.append(v)
                    add(txt, intent, tag, "|".join(val))
                    if k < PREFIXED_SLOTS and len(txt.split()) <= 10:
                        for v in variants(" ".join(txt.split())): add(v, intent, tag, "|".join(val))
    return out

assert "can you set a timer" in variants("set a timer") and "gee bo what time is it" in variants("what time is it")
assert "can you what time is it" not in variants("what time is it")

if __name__ == "__main__":
    import collections, json, sys
    rows = expand()
    by = collections.Counter((t, i) for _, i, t, _ in rows)
    print(len(rows), "sentences,", len({i for _, i, _, _ in rows}), "intents")
    for tag in ("local", "persona", "internet", "lan"):
        ints = sorted({i for (t, i) in by if t == tag})
        print(tag, len(ints), "intents", sum(v for (t, _), v in by.items() if t == tag), "sentences")
    json.dump(rows, open(sys.argv[1] if len(sys.argv) > 1 else "phrases.json", "w"))
