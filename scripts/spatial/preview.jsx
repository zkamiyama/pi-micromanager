import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Narrator } from "../../roam/narrator.tsx";
const channels = [
	[
		"api",
		"implementer",
		"注文 API",
		"よし、注文を保存できたよ！次は二重送信を試すね。",
	],
	[
		"mobile",
		"implementer",
		"スマホ画面",
		"いま、スマホの画面でボタンの位置を直してるよ。",
	],
	[
		"review",
		"qc",
		"決済の検証",
		"あっ、待って！同じ注文が二回決済されています。",
	],
	[
		"mm-final-integration",
		"qc",
		"統合レビュー",
		"再現しました。修正が入るまで、統合を保留します。",
	],
	[
		"plan",
		"planner",
		"進行管理",
		"ここで一旦止めよう。二重決済の原因を先に確認してくれ。",
	],
];
const steps = channels.map(([id, , title]) => ({ id, title }));
function Preview() {
	const [rows, update] = useState(() =>
		channels.map(([taskId, seat]) => ({
			taskId,
			seat,
			runId: "demo",
			live: true,
			model: "",
			entries: [],
		})),
	);
	const [text, edit] = useState("");
	function say(indices) {
		const at = Date.now();
		update((old) =>
			old.map((row, i) =>
				indices.includes(i)
					? {
							...row,
							entries: [
								...row.entries.slice(-7),
								{
									kind: "message_completed",
									at,
									text: text.trim() || channels[i][3],
								},
							],
						}
					: row,
			),
		);
	}
	return (
		<main data-mm-audio-root="">
			<small>PI MICROMANAGER　 /　 SPATIAL AUDIO　 •　 SIMULATION</small>
			<h1>エージェントの試聴室</h1>
			<p>
				スピーカーをオンにしてから、聞きたい発言を選んでください。模擬の作業報告をこの端末で音声に変換します。
			</p>
			<section>
				<Narrator rows={rows} steps={steps} ja />
			</section>
			<article>
				<div className="bar">
					<h2>決済機能のテスト</h2>
					<button onClick={() => say([0, 1, 2])}>3人で発話</button>
					<button onClick={() => say([0, 1, 2, 3, 4])}>全員で発話</button>
				</div>
				<input
					className="custom"
					placeholder="任意の文章で試す場合はここに入力"
					value={text}
					onChange={(e) => edit(e.target.value)}
					maxLength={400}
				/>
				{channels.map(([id, , name, line], i) => (
					<button data-mm-step={id} className="line" key={id} onClick={() => say([i])}>
						<b>▷　{name}</b>
						<span>{text.trim() || line}</span>
					</button>
				))}
			</article>
		</main>
	);
}
createRoot(document.getElementById("root")).render(<Preview />);
