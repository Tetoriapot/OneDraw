# GitHub公開前チェックリスト

この文書は、人による最終確認が必要な項目を残すためのチェックリストです。公開操作そのものは、すべて確認した後に行います。

## 権利と公開範囲

- [ ] TeToriapotが、ソースコード、仕様書、文章の公開権限を確認した
- [ ] `public/og.png` の作成者・出典と公開条件を確認した
- [ ] `public/data/topics.ja.json` の作成者・出典と公開条件を確認した
- [ ] アイコン、画像、お題データに第三者の権利を侵害する内容がないことを確認した
- [ ] `.openai/hosting.json`、プロンプト、実装計画、受入報告を含む全追跡ファイルを公開してよいことを確認した
- [ ] All rights reservedのまま公開するか、別のライセンスを付与するかを権利者が決定した

## 問い合わせと公開文書

- [ ] [TeToriapot](https://tetoriapot.sakura.ne.jp/index.html)から実際に問い合わせできることを確認した
- [ ] 未公開の脆弱性について、安全な連絡方法を案内できることを確認した
- [ ] `PRIVACY.md`、`TERMS.md`、`SECURITY.md`、`NOTICE.md`の内容を運営者が確認した
- [ ] 提供地域や運営形態に応じて、必要なら専門家による確認を行った

## GitHub設定

- [ ] リポジトリの可視性を変更する直前に、Git履歴を含む秘密情報スキャンを再実行した
- [ ] Secret scanning、Dependabot alerts、Private vulnerability reportingを有効化した
- [ ] 既定ブランチのPull Request必須化とCI必須化を設定した
- [ ] Actionsの許可範囲を確認し、信頼できないPull Requestへ書き込み権限やSecretを渡していない
- [ ] Pagesを使う場合は、Settings → Pagesの配信元をGitHub Actionsに設定した
- [ ] GitHub Pagesでは任意のセキュリティレスポンスヘッダーを設定できない制約を了承した、またはヘッダーを設定できる配信先を選んだ

## 公開後

- [ ] 公開URLでホーム、公開情報、問い合わせ、バックアップ、PWA更新を確認した
- [ ] 検索掲載の方針、OG画像、canonical URLを確認した
- [ ] 公開停止時も取得済みPWAキャッシュとLocalStorageは自動回収できないことを運営者が理解した
