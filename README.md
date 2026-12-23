# YoutubeKit

観たい動画を選び、選んだ分だけ再生する、個人用YouTubeキューアプリです。

**v2.0.6** / [公開アプリ](https://youtube-kit.tokana2212.workers.dev/) / [スマホでの使い方](docs/スマホでの使い方.md)

横画面の映像ずれを調べる場合は、設定の「表示ずれの比較画面」または [表示比較](https://youtube-kit.tokana2212.workers.dev/?lab=layout) を使います。条件・手順・結果の読み方は [表示ずれの実機切り分け](docs/表示ずれの実機切り分け.md) を参照してください。

設定の「再生位置」で視聴割合の下限・上限を指定して一覧を絞れます。未視聴は0%です。初期値は0〜100%で、手動の非表示設定はそのまま保持します。

登録チャンネルの動画からキューを作り、最後の動画で再生を終了します。PCを閉じても公開アプリを使用できます。動画の取得・再生にはインターネット接続が必要です。

## 使い方

1. Safari・Chrome・Edgeなどの通常のブラウザで開き、自分のGoogleアカウントに接続します。
2. 右上の更新で、登録チャンネルと動画を取得します。
3. サムネイルをタップしてキューへ追加します。数字が再生順で、再タップすると削除します。
4. 下の再生キュー、または横長画面のキュー枠を押して並べ替え・削除・名前付き保存を行います。
5. 「再生開始」で選んだ動画を連続再生し、最後で終了します。保存キューは再生後も残ります。

- 再生開始の左にあるごみ箱は、キューの全削除です。確認でキャンセルできます。
- 再生画面のキュー一覧で動画を押すと、設定に応じて保存位置または先頭から再生します。最後まで再生した後も選び直せます。
- 埋め込みプレーヤーのシークバーと標準操作は使用できます。通常はプレーヤー直下のアイコンで、前の動画、10秒戻る、再生・一時停止、10秒進む、次の動画を操作してください。下の前・次は保存位置から確実に再生します。
- 「再生開始」でキューを準備し、前回の動画が残っていればそこから、なければ先頭から自動再生します。端末に制限された場合は「再開」を押します。
- キューのハンドルをドラッグしている間は対象を青枠で、移動予定位置を緑線で表示します。
- キュー詳細で動画ごとの右端にある「×」を押すと、その動画をキューから削除できます。
- キュー詳細または再生画面の「このキューを保存」で、名前を付けて複数保存できます。一覧見出し上の「保存したキューを選択」は新しく保存した順で、現在のキュー末尾へ追加できます。
- 最後に再生した動画が現在のキューに残っている場合、次の「再生開始」ではその動画から再開します。動画ごとの位置もこのブラウザへ保存し、設定がオンなら途中から再生します。本家YouTubeの視聴位置とは同期しません。
- 設定では途中位置を使うかと、位置の保存間隔（なし、1、2、3、5、10、36、60秒）を選べます。途中再生をオフにしても位置と最後に再生した動画は保存します。「なし」はアプリが把握できる切替・終了時だけ保存します。
- 名前付きキューには保存時の再生動画と動画ごとの位置も記録します。そのキューを選ぶと、記録された履歴を現在のキューへ反映します。
- 左上のYoutubeKitロゴを押すと、再生位置を保存してから「すべてのチャンネル」の一覧先頭へ戻ります。保存キューと設定は残ります。
- 動画一覧やキュー詳細のタイトル側から操作メニューを開けます。初期値では視聴割合が95%以上の動画に「未視聴にする」、それより下の動画に「視聴済みとしてマーク」が表示されます。回転矢印の「未視聴にする」は再生位置を0秒に戻します。割合は設定の「再生位置」にある「視聴済みとみなす割合」で変更できます。目のアイコンで非表示動画も表示できます。
- 設定で表示密度、表示件数、短い動画の除外分数を変更できます。初期値は3分以下を除外します。Shortsだけを正確に判別する機能ではありません。
- 2回目以降の通常更新では、登録チャンネルの新着を最大6チャンネルずつ並行して確認します。端末からの1リクエストで最大18チャンネルまで処理し、待ち時間を減らします。
- 再生中は設定の「再生画面」で、通常の横画面の幅÷高さを1.0〜10.0の範囲で0.1刻みで変更できます。初期値は2.2です。シアターの左の最大化ボタンで、画面に合わせた固定表示へ切り替えます。
- シアターモードは再生中の画面右上のアイコンで即座に開始します。明るさは設定で1〜100%から選択でき、再生中も設定を開けます。左スワイプで10秒戻し、右スワイプで10秒進め、トリプルタップで再生・一時停止を切り替えます。シアターボタンの位置をタップ、または3秒長押しで解除します。
- シアターの明るさはアプリ表示の調整です。本体の輝度やブラウザのアドレスバーは変わりません。バックグラウンド・画面ロック中の連続再生には対応しません。
- iPhoneではSafariの共有から「ホーム画面に追加」して使えます。

ローカルへの自動保存に加え、同じ許可Googleアカウントで保存キュー・非表示・共通設定・再生位置・チャンネルごとの最終視聴時刻をクラウド同期します。チャンネル一覧の「最近視聴した」は同期した時刻で並べます。保存キューはUUIDで統合し、未登録IDだけを追加します。現在のキューはブラウザごとに保存し、他ブラウザでの操作では自動置換しません。

設定の「クラウド保存と同期」で、自動同期全体のオン・オフ、再生位置の定期送信（初期30秒）、他ブラウザの定期確認（初期60秒）を変更できます。間隔はオフ・15・30・60・120・300・600秒です。同期設定・表示密度・シアターの明るさはブラウザ専用です。手動同期・別ブラウザのキュー引き継ぎ・バックアップ復元もここから行います。詳細は[クラウド同期の設計と使い方](docs/クラウド同期.md)を参照してください。

再生画面の「概要欄」から全文を開き、青い時刻を押すと動画内を移動できます。更新したプライバシーポリシーへの同意後、高評価状態を表示します。YouTubeへの高評価・コメント操作には追加のGoogle同意が必要です。コメントは、YouTubeKitから投稿したトップレベルコメントを1動画につき1件管理します。[スマホでの操作と復旧方法](docs/スマホでの使い方.md#概要欄高評価コメント)

## 自分用の環境を作る

**1つの配備につき利用者は1人です。** この公開アプリには所有者のアカウント制限があります。他の人が使う場合は、ソースを自分のフォルダへ用意し、各自のGoogle Cloud・Cloudflare・D1で配備してください。複数人が同じURLへ自由に登録するサービスではありません。

必要なものはNode.js 24 LTS、Googleアカウント、公開する場合はCloudflareアカウントです。秘密値をチャットやGitへ貼らないでください。

他の人へソースを渡すときは `.dev.vars`、`wrangler.production.jsonc`、`.wrangler/` を含めず、その人自身の認証情報で設定してください。

### 1. インストールとGoogle設定

プロジェクトのフォルダで実行します。Windows PowerShellでは `npm.cmd` を使えます。

```powershell
npm.cmd ci
npm.cmd run secrets:init
```

`.dev.vars` がなければ作成し、32バイトの暗号鍵を自動生成します。既存ファイルは上書きしません。

1. YouTubeKitで使うGoogleアカウントで [Personal モードの設定画面](https://console.cloud.google.com/auth/overview/personal) を開きます。作成したアカウントだけがこのクライアントを使用できます。
2. 新しいPersonalプロジェクトを選び、**ウェブ アプリケーション** のOAuthクライアントを作成します。ローカルで使う場合は承認済みリダイレクトURIへ `http://127.0.0.1:5173/auth/callback` を登録します。公開用には公開URLに `/auth/callback` を付けたURIも登録します。
3. 作成したプロジェクトで [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) を有効にし、OAuthクライアントの認証情報を安全な場所に保存します。

YouTubeKitはGoogle接続時に `openid`、`email`、`https://www.googleapis.com/auth/youtube.readonly` を要求します。設定で「高評価・コメントを許可」を選ぶと `https://www.googleapis.com/auth/youtube.force-ssl` の追加同意へ進みます。別のYouTube APIキーは不要です。Personal モードではTestingの7日間の認可期限と未確認アプリの警告が適用されません。 [Google の説明](https://support.google.com/cloud/answer/15544987#personal-mode)

`.dev.vars` を手元のエディターで編集します。

| 項目 | 内容 |
| --- | --- |
| `GOOGLE_CLIENT_ID` | 作成したWeb用OAuthクライアントのID |
| `GOOGLE_CLIENT_SECRET` | 同じクライアントのSecret |
| `TOKEN_ENCRYPTION_KEY` | 自動生成した値を維持。保存トークンの復号に必要 |
| `ALLOWED_GOOGLE_EMAIL` | 使用する自分のGoogleメールアドレス |
| `ALLOWED_GOOGLE_SUB` | 初回は空欄。指定する場合はメールより優先 |

初回ログインでGoogleの不変ID（sub）をDBへ固定します。後からメール設定だけを変えても、別人への切り替えはできません。

### 2. PCで起動

```powershell
npm.cmd run db:migrate
npm.cmd run worker:dev
```

別のターミナルで実行します。

```powershell
npm.cmd run dev
```

[ローカルアプリ](http://127.0.0.1:5173/) を通常のブラウザで開き、設定からGoogleへ接続して更新します。認証にはCodex等の内蔵ブラウザを使わないでください。

- `.dev.vars` を変更したらバックエンドを停止・再起動します。
- `localhost` と `127.0.0.1` は混在させず、アクセス先・APP_ORIGIN・Googleの登録URIを揃えます。
- Google未設定またはバックエンド未起動のローカル環境はサンプルモードです。
- PCのローカルURLはスマホから開けません。PCを閉じて使うには次の公開配備を行います。

### 3. 自分のCloudflareへ公開

ここは**新しく自分用の環境を作る場合**の手順です。既に公開済みの環境を更新するだけなら次節へ進んでください。

```powershell
npx.cmd wrangler login
npx.cmd wrangler whoami
npx.cmd wrangler d1 create youtube-kit
```

表示された自分のアカウントIDとD1のdatabase_idを控えます。[Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers/workers-and-pages) で自分のworkers.devサブドメインも確認・設定します。

配備プロファイルを作る前に、`wrangler.jsonc` の **env.production** を自分の値へ変更してください。既存の開発者のaccount_id・database_idをそのまま使わないでください。

| 場所 | 設定 |
| --- | --- |
| `account_id` | 自分のCloudflareアカウントID |
| `name` | 公開するWorker名。例: `youtube-kit` |
| `vars.APP_ORIGIN` | 公開URL。例: `https://youtube-kit.自分のサブドメイン.workers.dev` |
| `d1_databases[0].database_name` | 作成したD1名 |
| `d1_databases[0].database_id` | 作成したD1のID |
| `vars.ALLOW_DEMO` | `false` のまま |

Google Cloudの承認済みリダイレクトURIへ **自分の公開URL + `/auth/callback`** を追加して保存します。プライバシーポリシーのURLは公開URLの `/privacy.html` です。

以下の `YOUR_SUBDOMAIN` と `YOUR_D1_ID` は実際の値へ置き換えます。末尾の `/` は付けません。

```powershell
npm.cmd run deploy:configure -- --origin https://youtube-kit.YOUR_SUBDOMAIN.workers.dev --database-id YOUR_D1_ID
npm.cmd run deploy:check
npm.cmd run deploy:secrets
npm.cmd run db:migrate:production
npm.cmd run deploy
```

Worker名を変えた場合は、上の公開URLの先頭もその名前に合わせてください。

`deploy:configure` はGit対象外の `wrangler.production.jsonc` を作ります。既存ファイルは上書きしません。作成後の公開設定は、このファイルを手元で編集してください。

`deploy:secrets` は `.dev.vars` からGoogle Client ID・Secret・暗号鍵・許可メールまたはsubだけを読み、Workers Secretsへ送ります。秘密値をコマンドの引数やログへ出しません。通常の再配備でSecretsを登録し直す必要はありません。

公開URLをSafari等で開き、改めてGoogle接続・初回更新を行います。ローカルDB、Cookie、キューは公開版へ自動移行しません。

## 公開アプリを更新する

```powershell
npm.cmd run deploy:check
# 新しいマイグレーションがある場合だけ
npm.cmd run db:migrate:production
npm.cmd run deploy
```

Cloudflareのログイン期限が切れた場合は `npx.cmd wrangler login` を再実行します。

スマホでは再生を終了し、設定の「アプリの更新を確認」を押します。設定を閉じ、一覧上部の「アプリを更新」で適用します。保存キュー・非表示・設定は維持します。動画一覧の右上の更新は新着取得で、アプリ更新とは別です。

旧版でGoogle接続後や再読み込み時に `ERR_FAILED` が出た場合は、自分の公開URLの `/recover` を開き、「修正版を適用して開く」を押します。

## 既存の公開アプリをPersonal モードへ切り替える

Externalのプロジェクトを使っている場合は、YouTubeKitを利用中の同じGoogleアカウントでPersonal用のクライアントを新しく作成します。

1. [Personal モードの設定画面](https://console.cloud.google.com/auth/overview/personal) でウェブ アプリケーションを作成し、現在の公開URLに `/auth/callback` を付けたURIを登録します。
2. 新しいプロジェクトで [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) を有効にします。作成画面からOAuthクライアントのJSONをダウンロードし、Git管理外の場所に保存します。
3. プロジェクトのフォルダから以下を実行します。パスはダウンロードしたJSONの実際のパスに置き換えます。

```powershell
npm.cmd run deploy:secrets -- --oauth-client "C:\path\to\client_secret.json"
```

4. 公開アプリを開き、同じGoogleアカウントで連携して、動画一覧の更新が通ることを確認します。すでにログインしている場合は、設定から一度「ログアウト」してからGoogleに接続し直せます。「接続解除とサーバーデータ削除」は保存データを削除します。

切り替えコマンドは本番WorkerのOAuth Client IDとSecretをまとめて更新します。公開URL、D1、暗号鍵、許可アカウントの設定を引き継ぎます。ローカルでも同じクライアントを使う場合は、ローカル用リダイレクトURIを登録して `.dev.vars` のIDとSecretも更新してください。旧クライアントへ戻す場合は、旧クライアントのJSONで同じコマンドを実行して再連携します。

## Googleアカウントを変える

同じGoogleアカウントへ再接続するだけなら、設定の「Googleへ再接続」を使います。別のアカウントへの変更には所有者固定の切り替えが必要です。

既存データを消さずに変更する方法は、**新しいD1で別の所有者として初期化する**ことです。以下の作業は自分で切り替えるときだけ行ってください。

1. 必要なら現在のアカウントでログアウトします。旧DBは残します。接続解除ボタンだけでは所有者固定は解除されません。
2. Personal モードを使う場合は、新しいアカウントでPersonal用のクライアントを作成し、同じコールバックURIを登録します。既存のExternal / Testingを使う場合は、新しいアカウントをテストユーザーへ追加します。
3. 自分のCloudflareに別名のD1を作成します。例: `npx.cmd wrangler d1 create youtube-kit-next`。
4. `wrangler.production.jsonc` のDB名・IDを新しいDBへ変更します。将来作り直す場合に備え `wrangler.jsonc` の本番側も揃えます。
5. `.dev.vars` の許可メールを新しいアカウントにし、subを使わない場合は空欄にします。Client ID・Secretを変更する場合もここへ設定します。暗号鍵は安易に変更しません。
6. 以前の本番Secretに `ALLOWED_GOOGLE_SUB` を登録していた場合は、Cloudflareの当該WorkerのSecretsから古い指定を削除します。**ローカルで空欄にしても既存の本番Secretは削除されません。** 許可対象を本番の `vars` に記載している場合も古い値を残さないでください。
7. `npm.cmd run deploy:secrets` → `npm.cmd run db:migrate:production` → `npm.cmd run deploy` を実行します。
8. 公開URLで新しいGoogleアカウントに接続し、初回更新します。以前の所有者のキューや動画は自動移行しません。

他の人に渡す場合は、この切り替えで自分の公開環境を共有するより、その人自身のGoogle Cloud・Cloudflareへ新しく配備してください。ローカルで別人の環境を試す場合も、別の作業フォルダ・`.dev.vars`・ローカルDBを用意すると元のデータを維持できます。

## エラー・制約

| 状況 | 対処 |
| --- | --- |
| Google設定が未設定 | `.dev.vars` またはWorkers Secretsを確認。ローカルはバックエンド再起動 |
| `redirect_uri_mismatch` | Googleの登録URI・APP_ORIGIN・アクセスURLを完全に一致させる |
| 別アカウントが拒否される | 許可メール／subと所有者固定を確認。上の切り替え手順を使う |
| 接続期限切れ | 設定から再接続。External/Testingでは今回の権限構成の更新トークンは通常7日で期限切れ |
| 一部チャンネルを取得できない | 他の取得は継続。設定の警告を確認し、更新で再試行 |
| 過去動画が足りない | 個別チャンネルを選び「さらに表示」。過去分を取り直す場合は設定から再取得 |
| 自動再生が止まる | 再生画面の「再開」を押す |
| シアターが解除できない | 画面を動かさず3秒長押し。PCではEscape／Enterも使用可能 |

動画情報・トークンはD1に保存し、トークンは暗号化します。キュー・非表示・設定はブラウザ保存です。オフラインでは保存済みのアプリ本体を開けますが、動画情報の再取得や再生はできません。YouTube公式プレーヤーの広告・ブランド表示は残ります。

## 開発と詳しい資料

React / TypeScript / Vite、Cloudflare Workers / Hono / D1、Google OAuth、YouTube Data API v3 / IFrame Player APIを使用しています。

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run worker:check
npm.cmd run test:worker
```

- [詳細なセットアップと差分取得](docs/セットアップ.md)
- [スマホでの使い方](docs/スマホでの使い方.md)
- [仕様書](SPEC.md)
- [技術検証レポート](docs/技術検証レポート.md)
- [Shorts除外調査](docs/Shorts除外調査.md)
- [Google OAuth公式](https://developers.google.com/identity/protocols/oauth2/web-server)、[トークンの有効期限](https://developers.google.com/identity/protocols/oauth2#expiration)
- [Cloudflare Wrangler / D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

秘密情報、`wrangler.production.jsonc`、`node_modules/`、`dist/`、`.wrangler/` はGit対象外です。再現性のため `package-lock.json` は管理します。Gitのステージ・コミット・pushはユーザーが行います。
