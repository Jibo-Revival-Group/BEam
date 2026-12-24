'use strict';
// Seasonal idle animations. The stock lists were dated 2017-18, so none has played since; these are the same entries
// (idle_animation_*_config.json and archived_seasonal_idle_animation_queries.json) on the same days every year.
// Left out: sports events that move or don't return (Olympics, World Cup, World Series, Derby, Indy 500), and entries
// with no animation tagged for that list. The 2017 "jiboticon" category is called "jiboji" now.
// [first day, last day, category, meta terms, weight, holiday that must be switched on]
// Without days: on the holiday itself, whose date moves.
const BOTH = [
    ['3-15', '5-31', 'emoji', ['flower'], 1],
    [null, null, 'emoji', ['stork'], 2, "Mother's Day"],
    [null, null, 'emoji', ['american-flag'], 1, 'Memorial Day'],
    [null, null, 'emoji', ['easter-egg'], 2, 'Easter'],
    [null, null, 'emoji', ['matzah-ball-soup'], 2, 'Passover'],
    [null, null, 'emoji', ['ramadan-lantern'], 0.3, 'Ramadan'],
    ['2-12', '2-12', 'ib', ['lincoln-beard'], 5],
    ['12-15', '2-28', 'ib', ['snowglobe'], 1],
    ['12-26', '2-28', 'ib', ['fireplace'], 1]
];
const SEASONAL = {
    BIG: BOTH.concat([
        ['1-1', '2-28', 'ib', ['snow-shoveling'], 0.5],
        ['1-2', '2-28', 'ib', ['skiing'], 1],
        ['1-25', '2-28', 'ib', ['snowboarding'], 1],
        ['2-2', '2-2', 'ib', ['groundhog'], 5],
        ['2-14', '2-14', 'ib', ['rose'], 2, "Valentine's Day"],
        ['3-5', '3-12', 'ib', ['blowing-bubbles'], 1],
        [null, null, 'ib', ['easter-bunny'], 2, 'Easter'],
        ['4-15', '8-31', 'ib', ['sunflower'], 0.2],
        [null, null, 'ib', ['flower-bouquet'], 2, "Mother's Day"],
        ['6-15', '8-31', 'jiboji', ['beach-ball'], 0.1],
        [null, null, 'jiboji', ['necktie'], 0.3, "Father's Day"],
        ['10-1', '10-20', 'jiboji', ['tree-stage-1'], 2],
        ['10-21', '10-25', 'jiboji', ['tree-stage-2'], 2],
        ['10-15', '10-31', 'jiboji', ['jack-o-lantern'], 1],
        ['10-15', '10-31', 'jiboji', ['pumpkin-carving', 'jack-o-lantern'], 2],
        ['10-28', '10-31', 'jiboji', ['ghost-flying'], 2],
        ['10-28', '10-31', 'jiboji', ['moon-bat'], 3],
        ['10-31', '10-31', 'jiboji', ['halloween-day'], 1000],
        ['12-5', '12-25', 'jiboji', ['jingle-bells'], 1, 'Christmas'],
        ['12-15', '12-24', 'jiboji', ['santa-sleigh'], 1, 'Christmas'],
        ['12-15', '12-25', 'jiboji', ['christmas-fireplace'], 1, 'Christmas'],
        ['12-24', '12-24', 'jiboji', ['milk-and-cookies'], 1],
        ['12-24', '12-25', 'jiboji', ['christmas-fireplace', 'santa-sleigh', 'jingle-bells'], 500, 'Christmas'],
        ['12-31', '12-31', 'jiboji', ['countdown-ball'], 3, "New Year's Eve"]
    ]),
    SMALL: BOTH.concat([
        ['1-2', '2-28', 'ib', ['skiing'], 1],
        ['6-15', '8-31', 'jiboji', ['beach-ball'], 0.3],
        ['10-28', '10-31', 'jiboji', ['ghost-boo'], 2],
        ['10-31', '10-31', 'jiboji', ['halloween-day'], 1000],
        ['10-31', '10-31', 'jiboji', ['eclipse'], 500],
        ['12-10', '12-23', 'jiboji', ['christmas-car'], 1],
        ['12-15', '12-25', 'emoji', ['christmas-lights'], 2, 'Christmas'],
        ['12-24', '12-25', 'emoji', ['christmas-lights', 'christmas-tree', 'santa'], 500, 'Christmas']
    ])
};
const dayNumber = day => { const parts = day.split('-'); return parts[0] * 100 + Number(parts[1]); };

// The idle queries in season: type is a MusingType, enabled a Set of holiday names, todays the names of today's.
module.exports = (type, date, enabled, todays) => {
    const today = (date.getMonth() + 1) * 100 + date.getDate();
    return SEASONAL[type].filter(entry => {
        const holiday = entry[5];
        if (!entry[0]) { return todays.indexOf(holiday) !== -1; }
        const from = dayNumber(entry[0]), to = dayNumber(entry[1]);
        const inSeason = from <= to ? today >= from && today <= to : today >= from || today <= to;
        return inSeason && (!holiday || enabled.has(holiday));
    }).map(entry => ({
        query: { category: entry[2], includeMeta: [], includeSomeMeta: entry[3].slice(), excludeMeta: entry[3][0] === 'fireplace' ? ['christmas-fireplace'] : [] },
        weight: entry[4]
    }));
};
