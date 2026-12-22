// Only the built-in demo has translated example content. Never translate
// user-authored task titles, descriptions, instructions or model output.
const example = new Map([
	["Improve invoice printing", "請求書の印刷レイアウトを改善"],
	["Format billing details", "請求先のデータを整形"],
	["Wrap long addresses", "住所の折り返しを実装"],
	["Adjust print preview", "印刷プレビューを調整"],
	["Test long addresses", "長い住所の回帰テスト"],
	["Synthesize independent diagnoses", "調査結果をまとめる"],
	[
		"Use a consistent format for postal codes, addresses and building names.",
		"郵便番号・住所・建物名を共通の形式にします。",
	],
	["Keep addresses of three lines or more inside the print area.", "3行以上の住所も印刷範囲に収めます。"],
	["Match the preview and print margins on portrait A4 pages.", "A4縦でプレビューと印刷の余白を揃えます。"],
	["Wait for address wrapping and print preview to pass QC.", "実装とプレビューの両方がQCに合格すると開始できます。"],
]);
export function exampleText(text: string) {
	return example.get(text) ?? text;
}
