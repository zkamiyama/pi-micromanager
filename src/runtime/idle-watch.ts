/** Advisory for one supervised Durable conversation. Tools have their own
 * deadlines. Paused workflows and pending approvals have no live turn. */
export class IdleWatch {
  private timer:ReturnType<typeof setTimeout>|undefined;
  private active=false;
  private tools=0;

  constructor(private readonly delay:number,private readonly warn:()=>void){}
  start():void{this.active=true;this.progress();}
  close():void{this.active=false;this.cancel();}
  beginTool():void{this.tools++;this.cancel();}
  endTool():void{this.tools--;this.progress();}

  progress():void{
    if(!this.delay||!this.active||this.tools)return;
    this.cancel();
    this.timer=setTimeout(()=>{
      this.timer=undefined;
      // A new progress signal is required before the next advisory.
      if(this.active&&!this.tools)this.warn();
    },this.delay);
    this.timer.unref();
  }
  private cancel():void{
    if(this.timer)clearTimeout(this.timer);
    this.timer=undefined;
  }
}
