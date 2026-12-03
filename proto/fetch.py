import json,urllib.request,time,collections,sys
G="https://api.geckoterminal.com/api/v2"
def get(u):
    for i in range(5):
        try:
            r=urllib.request.Request(u,headers={"Accept":"application/json;version=20230302","User-Agent":"pool-leader/0.1"})
            return json.load(urllib.request.urlopen(r,timeout=25))
        except Exception as e:
            print("retry",u[-60:],e,file=sys.stderr);time.sleep(4)
toks={"SOL":"So11111111111111111111111111111111111111112","PUMP":"pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn","PENGU":"2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv","JUP":"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"}
out={}
for n,b in toks.items():
    time.sleep(2.2)
    t=get(f"{G}/networks/solana/tokens/{b}/pools?page=1")
    pools=[]
    for p in t['data']:
        at=p['attributes']
        liq=float(at['reserve_in_usd'] or 0);vol=float(at['volume_usd']['h24'] or 0)
        # quote must be a price-comparable asset; require token be base, and USD OHLCV
        if p['relationships']['base_token']['data']['id'][7:]==b and liq>20000 and vol>20000 and not (n=="SOL" and liq>1e8):
            q=p['relationships']['quote_token']['data']['id'][7:]
            pools.append((p['relationships']['dex']['data']['id'],p['id'][7:],at['name'],liq,vol,q))
    pools=pools[:8]
    out[n]={"token":b,"pools":[]}
    for dex,addr,name,liq,vol,q in pools:
        time.sleep(2.2)
        o=get(f"{G}/networks/solana/pools/{addr}/ohlcv/minute?aggregate=1&limit=1000&currency=usd&token=base&include_empty_intervals=true")
        l=o['data']['attributes']['ohlcv_list'] if o else []
        out[n]["pools"].append({"dex":dex,"pool":addr,"name":name,"liq":liq,"vol24":vol,"ohlcv":l})
        print(n,dex,name,len(l),l[0][0] if l else None,l[-1][0] if l else None,flush=True)
json.dump(out,open("data/minute_public.json","w"))
