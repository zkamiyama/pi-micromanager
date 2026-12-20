import {createHash} from "node:crypto";

export const recoveryHint="Change approach. The same tool call failed three times with the same result. Inspect the relevant state or choose different arguments. If blocked, report the blocker without claiming success.";

/** One live conversation, one digest. Count decisions across model requests,
 * so a batch of duplicate calls cannot consume the recovery opportunity. */
export class ToolProgress {
  private last="";
  private count=0;
  private request=0;
  private counted=-1;
  constructor(private readonly limit=0){}
  nextRequest():void{this.request++;}
  reset():void{this.last="";this.count=0;this.counted=-1;}
  failure(tool:string,args:unknown,error:unknown):"hint"|"stop"|undefined{
    const fingerprint=createHash("sha256").update(JSON.stringify([tool,args,error])).digest("hex");
    if(fingerprint!==this.last){
      this.reset();
      this.last=fingerprint;
    }
    if(this.counted===this.request)return;
    this.counted=this.request;
    this.count++;
    if(this.limit&&this.count>=this.limit)return "stop";
    if(this.count===3)return "hint";
    return;
  }
}
