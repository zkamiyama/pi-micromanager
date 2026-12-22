/** Only a missing or unusable result may be deferred while other admitted
 * runs settle. Authority, storage, snapshot and control errors are fatal. */
export class MissingCompletion extends Error {
  constructor(readonly runId: string, message: string) { super(message); }
}
