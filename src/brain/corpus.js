import { pick, chance } from '../util.js';

// 話題ごとの会話パーツ。phase: open → react → expand → agree → close
export const TOPICS = [
  {
    id: 'coffee',
    label: 'コーヒー',
    open: ['今コーヒー淹れてる', '朝からコーヒー2杯目', 'この豆ちょっと酸味強いな'],
    react: ['それどこの豆？', '朝から2杯は飲みすぎでは', '酸味強いの苦手なんだよな'],
    expand: ['浅煎りだとそうなるよ', '豆の産地変えたら印象変わるかも', 'ミルク入れると飲みやすいよ'],
    agree: ['たしかに浅煎りは好み分かれるね', '産地で全然違うのは分かる', 'ミルク案はアリかも'],
    close: ['今度おすすめ教えて', 'とりあえず今日はこれで飲むわ'],
  },
  {
    id: 'ramen',
    label: 'ラーメン',
    open: ['昼ラーメン行きたい気分', '新しい店できてたの気づいた', '家系食べたくなってきた'],
    react: ['何系の店？', '昼ラーメンは正義', '家系いいな'],
    expand: ['駅前のとこ？それ気になってた', 'にんにく入れ放題の店だったら行く', 'ライス必須でしょ'],
    agree: ['にんにく入れ放題は強い', 'ライスは確定だね', '駅前の店は並ぶかも'],
    close: ['今度一緒に行く？', 'ラーメン食べたら眠くなるの確定'],
  },
  {
    id: 'game',
    label: 'ゲーム',
    open: ['昨日のアップデート重すぎた', '新キャラの性能おかしくない？', 'ランク戦3連敗した'],
    react: ['それ修正入るでしょ', '3連敗はメンタルくるね', '新キャラ強いって聞いた'],
    expand: ['ナーフ待ちだと思う', '1回休むと戻るよ', 'まだ調整中らしいよ'],
    agree: ['ナーフ来るまでは触らないわ', '一回離れるの大事だね', '調整中なら様子見でいいか'],
    close: ['今日はカジュアルで遊ぶ', '次のパッチに期待しよう'],
  },
  {
    id: 'weather',
    label: '天気',
    open: ['今日めちゃ寒くない？', '雨の音で目が覚めた', '日差し強すぎて移動つらい'],
    react: ['朝から震えたわ', '傘持ってないんだけど', '日焼け止め必須だね'],
    expand: ['上着もう一枚要るレベル', '折りたたみ傘あるよ', '昼は帽子ないと無理'],
    agree: ['上着は正解だと思う', '折りたたみあると安心だね', '帽子大事'],
    close: ['お互い体調気をつけよう', '明日は少しマシだといいね'],
  },
  {
    id: 'sleep',
    label: '睡眠',
    open: ['3時間しか寝てない', '夜中に2回起きた', '寝る前のスマホやめられない'],
    react: ['それはしんどい', '夜中に起きるの辛いよな', 'スマホは分かる'],
    expand: ['昼に20分だけ寝るといいよ', '室温下げると違うよ', '通知切るだけで変わるよ'],
    agree: ['20分だけなら効きそう', '室温は盲点だった', '通知切るの試してみる'],
    close: ['今日は早めに寝るわ', '睡眠は大事にしないとね'],
  },
  {
    id: 'music',
    label: '音楽',
    open: ['新譜ずっと聴いてる', 'このプレイリスト当たりだった', 'イヤホン新しくした'],
    react: ['どの曲がいいの？', 'プレイリスト共有してよ', 'イヤホン何買ったの'],
    expand: ['3曲目が特に好き', '共有は後で送る', '同じ型の持ってたけど低音強いよ'],
    agree: ['3曲目いいよね', '共有待ってる', '低音強めは好みだな'],
    close: ['今度おすすめ交換しよう', '作業用にちょうどいいわ'],
  },
  {
    id: 'work',
    label: '仕事・勉強',
    open: ['今日タスク多すぎる', 'レポート終わらない', '会議3連続で疲れた'],
    react: ['タスクは見える化した？', 'レポート何文字？', '会議3連続は重い'],
    expand: ['まず3つだけ書き出すといいよ', '2000字くらい', '1本飛ばしていいと思う'],
    agree: ['書き出したら少し楽になった', '2000字はしんどい', '飛ばすのはアリだね'],
    close: ['お互い無理せずやろう', 'あと1個終わらせたら休憩する'],
  },
  {
    id: 'movie',
    label: '映画・アニメ',
    open: ['話題の映画観てきた', 'アニメの新シリーズ始まったね', '配信で何か観たい'],
    react: ['どうだった？', '評判いいよね', '何系の気分？'],
    expand: ['構成がきれいで好みだった', '作画がすごいらしいよ', '短編がおすすめ'],
    agree: ['それは観たいかも', '作画は大事', '短編いいね'],
    close: ['感想また聞かせて', '週末に観るリスト作るわ'],
  },
  {
    id: 'walk',
    label: '散歩・運動',
    open: ['昼に10分散歩した', '筋トレ再開しようか迷う', '歩数が足りなすぎる'],
    react: ['10分でも効くよ', '迷ってるなら軽くからでいい', '歩数気にしだすとキリないよね'],
    expand: ['外の空気で頭切り替わるしね', '自重で十分だと思う', '1日6000歩目標くらいがいい'],
    agree: ['散歩はメンタルにもいいね', '自重から始めるか', '6000歩なら現実的'],
    close: ['今日はもう少し歩いてくる', '継続できる範囲でやろう'],
  },
  {
    id: 'cat',
    label: '猫',
    open: ['うちの猫がまたキーボード乗ってきた', '猫の写真100枚溜まった', '猫が夜中走り回ってる'],
    react: ['定番すぎる', '100枚は保存して', '夜中は元気だよね'],
    expand: ['乗られると打てないんだよ', 'あとで数枚送る', '昼に遊ばせると違うよ'],
    agree: ['それは打てないわ', '送ってくれるの待ってる', '昼に遊ばせるの大事だね'],
    close: ['猫はいいよね', 'また写真ください'],
  },
];

const PHASE_PLAN = ['open', 'react', 'expand', 'agree', 'expand', 'close'];

const FILLER = {
  react: ['それな', 'なるほど', 'うーん、そうかな', 'たしかに'],
  expand: ['もう少し詳しく聞きたい', 'それでどうなったの', '別の角度だとどう？'],
  agree: ['分かる気がする', 'その考えはなかった', 'いいね'],
  close: ['また話そう', 'そろそろ別のこと話す？'],
};

const PERSONA = {
  a: { suffix: ['', 'w', 'ー', '😂', 'だね', 'かも'], prefix: ['', 'え、', 'いや、'] },
  b: { suffix: ['', 'ね', 'と思う', 'かも'], prefix: ['', 'たしかに、', 'うーん、', 'そうだね、'] },
};

const recent = new Map(); // topicId:kind -> 直近に使った文

export function pickTopic(excludeId) {
  const pool = TOPICS.filter((t) => t.id !== excludeId);
  return pick(pool);
}

export function phaseOf(index) {
  return PHASE_PLAN[Math.min(index, PHASE_PLAN.length - 1)];
}

export function nextLine({ topic, phase, otherName }) {
  const bank = topic?.[phase]?.length ? topic[phase] : FILLER[phase] ?? FILLER.react;
  const key = `${topic?.id ?? 'filler'}:${phase}`;
  const used = recent.get(key) ?? new Set();
  const fresh = bank.filter((l) => !used.has(l));
  const line = pick(fresh.length ? fresh : bank);
  used.add(line);
  recent.set(key, used);
  return line.replaceAll('{other}', otherName);
}

export function applyPersona(key, text, personas) {
  const p = PERSONA[personas[key]] ?? PERSONA.a;
  let out = text;
  if (chance(0.25)) out = pick(p.prefix) + out;
  if (chance(0.3)) out = out + pick(p.suffix);
  return out;
}