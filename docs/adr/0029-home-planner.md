# 0029. Separate Home from Planner and start validated new DAGs by default

Home accepts requests in multi-project Studio. Select **Home** and **Planner** under Role models at workspace or project scope. In configuration, set `defaults.roles.home` or `profiles.<project>.roles.home` using the same model index and optional effort format as Planner. Omit the workspace Home role or set it to null to follow Planner. Existing saved role selections remain usable.

A separate Home model answers questions and requests clarification directly. For work, the planner receives the original request, recent context, project summaries and attached evidence. Both calls can incur charges. Matching profiles share a single initial request. The existing Antigravity planner override still applies to planning. The host freezes the originating Home contact for follow-ups and reports, independently of each destination's worker profile.

The Home composer defaults to automatic approval of new Planner DAGs. This can create local projects when project creation is enabled. Turn it off before sending to edit the plan first. The browser stores this preference and the separate automatic Home briefing preference for the current Studio origin. Manual tasks and restored drafts always require Start.

The authenticated plan operation starts work only when the client sends autoStart=true. Preview-only API clients retain their behavior. The host validates all destinations, steps, dependencies and profiles, records the Home routes and uses the ordinary batch launch path. A question with no proposed work starts nothing. Conflicting settings or destination changes during planning require resubmission. Git operations, active DAG edits, holds, winner selection and publication retain their existing gates.
