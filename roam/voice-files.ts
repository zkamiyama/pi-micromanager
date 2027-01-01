// Public model data only. Never use a URL or file name supplied by the client.
export const voiceRelease = "voice-ja-v1.0.0";
export const voiceFiles = [
	{
		name: "chibi-tts-ja-q4.gguf",
		size: 3236608,
		sha: "e41ddf42c5b166d996fb05e1a4f6873516d4c15e485898f061bacd52eab8f2b6",
	},
	{
		name: "chibi-yomi-q4.gguf",
		size: 6764960,
		sha: "a3257c28c7c8666c9918bcd59e9865098d94382af58bb515198816bade85a873",
	},
	{ name: "words.tsv", size: 193974, sha: "81fe65501b38d1428b8b23b721163d4cd80a2add9789f30fa1b66f799c0e5c3e" },
] as const;
