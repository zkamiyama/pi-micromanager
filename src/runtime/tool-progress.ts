import {createHash} from "node:crypto";

export const recoveryHint="Change approach. The same tool call failed three times with the same result. Inspect the relevant state or choose different arguments. If blocked, report the blocker without claiming success.";

export const cycleHint="Change approach. This cycle of failing tool calls has repeated three times. Check the underlying assumption or report the blocker. Do not claim success.";

/** Keep at most three repetitions of a three-call pattern. Only consecutive
 * model requests with one distinct failed operation contribute to a cycle. */
class FailureCycle {
  private recent:string[]=[];
  private request=-1;
  private period=0;
  reset(){this.recent=[];this.period=0;}
  observe(request:number,digest:string):boolean{
    if(request===this.request){
      if(digest!==this.recent.at(-1))this.reset();
      return false;
    }
    if(request!==this.request+1)this.reset();
    this.request=request;
    const repeated=this.period>0&&digest===this.recent.at(-this.period);
    this.recent.push(digest);
    if(this.recent.length>9)this.recent.shift();
    if(repeated)return false;
    this.period=0;
    for(const length of [2,3]){
      const window=this.recent.slice(-3*length);
      if(window.length!==3*length||new Set(window).size!==length)continue;
      if(window.every((value,i)=>value===window[i%length])){
        this.period=length;
        return true;
      }
    }
    return false;
  }
}

export class ToolProgress {
  private readonly cycle=new FailureCycle();
  private last="";
  private count=0;
  private request=0;
  private counted=-1;
  constructor(private readonly limit=0){}
  nextRequest():void{this.request++;}
  reset():void{this.cycle.reset();this.last="";this.count=0;this.counted=-1;}
  failure(tool:string,args:unknown,error:unknown):"hint"|"stop"|"cycle"|undefined{
    const fingerprint=createHash("sha256").update(JSON.stringify([tool,args,error])).digest("hex");
    const warn=this.cycle.observe(this.request,fingerprint);
    if(fingerprint!==this.last){
      this.count=0;this.counted=-1;
      this.last=fingerprint;
    }
    if(this.counted===this.request)return;
    this.counted=this.request;
    this.count++;
    if(this.limit&&this.count>=this.limit)return "stop";
    if(this.count===3)return "hint";
    if(warn)return "cycle";
    return;
  }
}
