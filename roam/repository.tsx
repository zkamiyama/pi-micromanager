import { Button, Stack } from "@earendil-works/elanor-react";
import { RowHeading, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Repository, WorkspaceCall } from "./workspace-api.ts";

export function RepositoryEditor({ project, call, ja }: { project: string; call: WorkspaceCall; ja: boolean }) {
	const [value, setValue] = useState<Repository>();
	const [path, setPath] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState(false);
	const text = (en: string, jp: string) => (ja ? jp : en);
	async function update(source?: string | null) {
		setBusy(true);
		setError(false);
		try {
			const r =
				source === undefined
					? await call("repository.get", { project })
					: await call("repository.set", { project, source, version: value!.version });
			if (r.project !== project) throw Error();
			setValue(r);
			setPath(r.source);
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}
	return (
		<details
			onToggle={(e) => {
				if (e.currentTarget.open && !value && !busy) void update();
			}}
		>
			<summary>{text("Repository", "リポジトリ")}</summary>
			<Stack gap="small" align="stretch">
				{value && (
					<>
						<RowHeading>
							{value.default
								? text("Project repository (default)", "プロジェクトリポジトリ（既定）")
								: text("Local Git repository", "ローカル Git リポジトリ")}
						</RowHeading>
						<input
							aria-label={text("Repository path", "リポジトリのパス")}
							value={path}
							disabled={busy}
							onChange={(e) => setPath(e.target.value)}
							spellCheck={false}
							style={{
								width: "100%",
								boxSizing: "border-box",
								padding: 8,
								color: "inherit",
								background: "transparent",
								border: "1px solid currentColor",
								borderRadius: 6,
							}}
						/>
						<RowNote>
							{text(
								"New DAGs use committed HEAD. Existing DAGs keep their repository.",
								"新しいDAGは確定済みのHEADを使います。既存のDAGの作業先は変わりません。",
							)}
						</RowNote>
						<Button disabled={busy || !path.trim() || path === value.source} onClick={() => void update(path)}>
							{text("Set repository", "リポジトリを設定")}
						</Button>
						{!value.default && (
							<Button hierarchy="tertiary" disabled={busy} onClick={() => void update(null)}>
								{text("Use project repository", "プロジェクトリポジトリに戻す")}
							</Button>
						)}
					</>
				)}
				{error && (
					<>
						<RowNote>
							{text(
								"Check the Git path and reload settings.",
								"Gitのパスを確認し、設定を再読み込みしてください。",
							)}
						</RowNote>
						<Button disabled={busy} onClick={() => void update()}>
							{text("Reload", "再読み込み")}
						</Button>
					</>
				)}
			</Stack>
		</details>
	);
}
