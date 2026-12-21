/** Admission at the SDK call boundary, not a notification hook whose errors
 * the SDK may report and suppress. Cancellation must remain possible at zero budget.
 * Bind delegated methods to the original SDK object to preserve private fields. */
import type {Context,AssistantMessage, AssistantMessageEventStream} from "@earendil-works/pi-ai";
import type {ObserveUsage} from "./model-usage.js";
import type {Models} from "@earendil-works/pi-ai/models";
const REQUESTS=new Set<PropertyKey>([
  "stream","streamSimple","complete","completeSimple",
  "streamDeferred","fetchDeferred","generateImages","classify",
]);
export function withModelBudget(models:Models,admit:()=>void|ObserveUsage,maxOutputTokens?:number,describe?:(context:Context)=>unknown,history?:(context:Context)=>Context):Models {
  if(maxOutputTokens!==undefined&&(!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1||maxOutputTokens>8192))
    throw new Error("Invalid per-request output bound");
  return new Proxy(models,{
    get(target,property){
      const value=Reflect.get(target,property,target) as unknown;
      if(typeof value!=="function")return value;
      return (...args:unknown[])=>{
        let observe:ObserveUsage|void=undefined;
        if(REQUESTS.has(property)){
          const hasContext=["stream","streamSimple","complete","completeSimple"].includes(String(property));
          if(hasContext&&describe){
            const context=args[1] as Context;
            const prompt="Current host capabilities for this request. Respect all restrictions even if a tool is listed.\n"+
              JSON.stringify(describe(context));
            // Leave the stored transcript and the caller's tool list intact.
            args[1]={...(history?.(context)??context),systemPrompt:[context.systemPrompt,prompt].filter(Boolean).join("\n")};
          }else if(hasContext&&history){
            args[1]=history(args[1] as Context);
          }
          observe=admit();
          if(maxOutputTokens!==undefined){
            // Automatic diagnosis uses text-only SDK requests. Unsupported
            // request types cannot escape its finite output allowance.
            if(!hasContext)
              throw new Error("Diagnostic model request kind is not bounded");
            const original=args[2];
            const options=original&&typeof original==="object"?original as Record<string,unknown>:{};
            const requested=options.maxTokens;
            args[2]={...options,maxTokens:typeof requested==="number"&&Number.isSafeInteger(requested)&&requested>0?
              Math.min(requested,maxOutputTokens):maxOutputTokens};
          }
        }
        const result=Reflect.apply(value,target,args);
        if(typeof observe==="function"){
          // result() observes completion without consuming stream events.
          // If persistence fails, the admitted row still counts as unknown.
          const response=property==="stream"||property==="streamSimple"?
            (result as AssistantMessageEventStream).result():
            property==="complete"||property==="completeSimple"?result as Promise<AssistantMessage>:undefined;
          void response?.then(observe).catch(()=>{});
        }
        return result;
      };
    },
  });
}
