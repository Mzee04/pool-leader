"""Prototype of Pool Leader math: Hasbrouck IS (bounds+midpoint), Gonzalo-Granger CS, cross-correlation lead-lag."""
import json,itertools,sys
import numpy as np

def build_panel(pools, min_active_frac=0.05):
    """pools: list of dicts with 'ohlcv' (desc [ts,o,h,l,c,v]). returns ts, logP (T x n), labels, activity"""
    series=[]
    for p in pools:
        a=sorted(p["ohlcv"],key=lambda r:r[0])
        series.append({r[0]:r for r in a})
    t0=max(min(s) for s in series); t1=min(max(s) for s in series)
    ts=np.arange(t0,t1+1,60)
    P=[];act=[];keep=[]
    for i,s in enumerate(series):
        # empty intervals are already ffilled by API (include_empty_intervals=true); re-ffill any missing grid holes
        c=np.array([s[t][4] if t in s else np.nan for t in ts],float)
        v=np.array([s[t][5] if t in s else 0 for t in ts],float)
        if np.isnan(c).all(): continue
        c=np.where(np.isnan(c),np.nan,c)
        idx=np.where(~np.isnan(c),np.arange(len(c)),0); np.maximum.accumulate(idx,out=idx); c=c[idx]
        if np.isnan(c[0]) : continue
        frac=(v>0).mean()
        if frac<min_active_frac: continue
        P.append(np.log(c)); act.append(frac); keep.append(i)
    return ts,np.array(P).T,keep,np.array(act)

def vecm_fit(logP,p=3):
    """VECM with known cointegrating vectors = spreads vs column 0 (law of one price).
    dP_t = alpha*(spread_{t-1}) + sum_j G_j dP_{t-j} + e_t  (no deterministic terms)."""
    T,n=logP.shape
    dP=np.diff(logP,axis=0)             # T-1 x n
    S=logP[:,1:]-logP[:,[0]]            # spreads (n-1)
    Y=dP[p:]
    X=[S[p:-1+len(S)][:len(Y)]]         # spread_{t-1}
    X=[S[p:T-1]]
    for j in range(1,p+1):
        X.append(dP[p-j:T-1-j])
    X=np.hstack(X)
    B,*_=np.linalg.lstsq(X,Y,rcond=None)
    E=Y-X@B
    k=n-1
    alpha=B[:k].T                       # n x (n-1)
    G=[B[k+(j)*n:k+(j+1)*n].T for j in range(p)]
    Omega=E.T@E/len(E)
    return alpha,G,Omega

def alpha_perp(alpha):
    u,s,vt=np.linalg.svd(alpha)         # alpha n x (n-1); left-null vector is last col of u
    return u[:,-1]

def hasbrouck(alpha,G,Omega):
    n=alpha.shape[0]
    ap=alpha_perp(alpha)
    G1=np.eye(n)-sum(G)
    beta_perp=np.ones((n,1))
    psi=(ap@G1@beta_perp)
    psi=ap/float(psi[0])                   # row vector, psi*1 = 1 (identical rows of long-run impact matrix)
    # Gonzalo-Granger component share
    cs=ap/ap.sum()
    # IS over all orderings
    lo=np.full(n,np.inf);hi=np.full(n,-np.inf)
    perms=list(itertools.permutations(range(n))) if n<=6 else [tuple(np.random.permutation(n)) for _ in range(720)]
    for perm in perms:
        perm=list(perm)
        Om=Omega[np.ix_(perm,perm)]+1e-18*np.eye(n)
        F=np.linalg.cholesky(Om)
        pf=psi[perm]@F
        is_=pf**2/(pf**2).sum()
        for a,idx in enumerate(perm):
            lo[idx]=min(lo[idx],is_[a]);hi[idx]=max(hi[idx],is_[a])
    return psi,cs,lo,hi

def xcorr_leadlag(logP,maxlag=5):
    r=np.diff(logP,axis=0); n=r.shape[1]
    r=(r-r.mean(0))/(r.std(0)+1e-12)
    T=len(r)
    L=np.zeros((n,n))                   # L[i,j] = sum_{k=1..K} rho(r_i,t ; r_j,t+k)^2 : i leads j
    best=np.zeros((n,n),int)
    for i in range(n):
        for j in range(n):
            if i==j: continue
            cc=[]
            for k in range(-maxlag,maxlag+1):
                if k>=0: c=np.mean(r[:T-k,i]*r[k:,j])
                else: c=np.mean(r[-k:,i]*r[:T+k,j])
                cc.append(c)
            cc=np.array(cc)
            L[i,j]=(cc[maxlag+1:]**2).sum()
            best[i,j]=np.argmax(np.abs(cc))-maxlag
    lead=(L-L.T)                         # i leads j if positive
    score=lead.sum(1)/(n-1)
    return score,best,L

if __name__=="__main__":
    d=json.load(open("data/minute_public.json"))
    for tok,v in d.items():
        pools=v["pools"]
        # drop non-USD-comparable (e.g. JUP/bSOL, JUP/JitoSOL, PENGU/POLLY): require USD price comparability via API currency=usd (still stale/LST premium), keep but flag
        pools=[p for p in pools if not any(x in p["name"] for x in ("bSOL","JitoSOL","POLLY"))]
        ts,LP,keep,act=build_panel(pools,min_active_frac=0.5)
        labels=[f'{pools[i]["dex"]}:{pools[i]["name"]}:{pools[i]["pool"][:4]}' for i in keep]
        print(f"\n=== {tok}: T={len(ts)} min  n_pools={len(keep)}")
        # ensure no multiple-pool duplicate cols issues; sort by liquidity (ref = most liquid)
        order=np.argsort([-pools[i]["liq"] for i in keep]); LP=LP[:,order]; labels=[labels[o] for o in order]; act=act[order]
        # spread sanity: mean abs spread bps
        sp=(LP[:,1:]-LP[:,[0]])
        print("  mean |spread| bps vs ref:",np.round(np.abs(sp).mean(0)*1e4,1),"stationarity proxy (std bps):",np.round(sp.std(0)*1e4,1))
        # lag selection by AIC
        best=None
        for p_ in (1,2,3,5,8):
            a,G,Om=vecm_fit(LP,p_); T_=len(LP)-p_-1; n=LP.shape[1]
            aic=np.log(np.linalg.det(Om+1e-18*np.eye(n)))+2*(p_*n*n+(n-1)*n)/T_
            if best is None or aic<best[0]: best=(aic,p_,a,G,Om)
        _,p_,a,G,Om=best
        psi,cs,lo,hi=hasbrouck(a,G,Om)
        score,bl,L=xcorr_leadlag(LP)
        print(f"  VECM lags={p_}  psi sum={psi.sum():.3f}  alpha_perp>0 all: {bool((cs>0).all())}")
        print("  %-48s %7s %7s %7s %7s %8s %8s"%("venue","act%","IS_lo","IS_hi","IS_mid","GG_CS","xcLead"))
        for i,l in enumerate(labels):
            print("  %-48s %6.1f%% %7.3f %7.3f %7.3f %8.3f %8.3f"%(l,act[i]*100,lo[i],hi[i],(lo[i]+hi[i])/2,cs[i],score[i]))
        mid=(lo+hi)/2; print("  IS_mid normalised:",np.round(mid/mid.sum(),3),"| CS all >0:",bool((cs>0).all()))
