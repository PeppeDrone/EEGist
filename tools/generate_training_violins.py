import argparse
import json
from pathlib import Path
import numpy as np
import pandas as pd
parser=argparse.ArgumentParser(description="Generate aggregate feature violins from an authorised training split.")
parser.add_argument('--features',type=Path,required=True,help='Input feature CSV, with id_export column')
parser.add_argument('--splits',type=Path,required=True,help='Split CSV, with id_export and split columns')
parser.add_argument('--output',type=Path,required=True,help='Output JSON path')
args=parser.parse_args()
data=pd.read_csv(args.features)
splits=pd.read_csv(args.splits)
train=data.merge(splits[['id_export','split']],on='id_export',validate='one_to_one').query("split == 'train'")
features=[]
for name in (n for n in data.columns if n!='id_export'):
    values=pd.to_numeric(train[name],errors='coerce').to_numpy(dtype=float)
    values=values[np.isfinite(values)]
    if len(values)>=2 and np.ptp(values)==0:
        features.append({'id':name,'available':False});continue
    if len(values)<30:
        features.append({'id':name,'available':False});continue
    bw=np.std(values,ddof=1)*len(values)**(-.2)
    lo=float(values.min()-bw);hi=float(values.max()+bw)
    if values.min()>=0:
        lo=max(0.0,lo)
    grid=np.linspace(lo,hi,101)
    density=np.exp(-.5*((grid[:,None]-values[None,:])/bw)**2).mean(axis=1)
    features.append({'id':name,'available':True,'n':len(values),'domain':[lo,hi],'density':np.round(density/density.max(),5).tolist(),'bandwidth':float(bw),'quantiles':np.quantile(values,[.05,.25,.5,.75,.95]).tolist()})
out={'schema_version':'1.2.0','reference':'training set','method':'Gaussian KDE, Scott bandwidth, 101 grid points, cut=1 bandwidth beyond observed minimum and maximum, lower bound clipped to zero when training values are nonnegative, peak-normalized; n >= 30; empirical q05 q25 median q75 q95','features':features}
args.output.write_text(json.dumps(out,separators=(',',':'))+'\n')
print('features',len(features),'available',sum(f['available'] for f in features),'training rows',len(train))
