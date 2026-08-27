# Contributing to OneDraw

不具合報告と機能提案を歓迎します。個人情報、バックアップ内容、認証情報、未公開の脆弱性は公開Issueへ投稿しないでください。脆弱性は `SECURITY.md` の方法で連絡してください。

## Issueを作成する前に

1. 既存IssueとREADMEの既知の制約を確認します。
2. 不具合では、ブラウザ、OS、再現手順、期待した結果を記載します。
3. LocalStorageやバックアップの実データは添付せず、必要なら個人情報を除いた最小例へ置き換えます。

## コード変更について

現在のリポジトリは公開閲覧用であり、オープンソースライセンスを付与していません。コードのPull Requestを送る前に、[TeToriapot](https://tetoriapot.sakura.ne.jp/index.html)へ相談してください。相談のないPull Requestは、権利関係を確認できないため取り込めない場合があります。

合意済みの変更を作成する場合は、Node.js 20.19以上または22.12以上を利用し、次をすべて成功させてください。

```bash
npm ci
npm run test
npm run typecheck
npm run build
```

既存のLocalStorage形式、通常タイマー、履歴、設定、再読み込み復元を壊さないことを確認し、利用者向けの変更はREADMEとCHANGELOGにも反映してください。
