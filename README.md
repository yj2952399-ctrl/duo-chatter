# duo-chatter

2体のDiscord botが延々と雑談して、サーバーが賑わっているように見せるbotです。
1プロセスで2体を動かすので、ホスティング枠は1つで済みます。

## 仕組み
- 話題プール + フェーズ(振り → 反応 → 掘り下げ → 同意 → 締め)で自然な流れを作る
- 発言ごとにランダムな間隔(既定9〜45秒)を置き、その間ずっとタイピング表示
- たまに連投、たまに相手の発言にリアクション
- `AI_BASE_URL` 等を設定するとOpenAI互換APIで文面を生成(未設定ならテンプレートのみで動作)

## 1. Discord側の準備
1. https://discord.com/developers/applications でアプリを**2つ**作成(A / B)
2. それぞれ Bot → **Message Content Intent** をON、トークンをコピー
3. 両方ともサーバーへ招待。権限は「メッセージを送信」「リアクションを追加」「メッセージ履歴を読む」だけ
4. 会話専用のテキストチャンネルを作り、IDを控える(チャンネル名を右クリック → IDをコピー)

## 2. ローカル確認
```bash
git clone https://github.com/<you>/duo-chatter.git
cd duo-chatter
npm install
cp .env.example .env   # トークン・CHANNEL_ID・GUILD_ID を記入
npm run deploy         # スラッシュコマンド登録
npm start