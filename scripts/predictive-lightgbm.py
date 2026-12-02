#!/usr/bin/env python3
"""Bounded, single-request JSON protocol. Persist only official LightGBM text models."""
import json, math, os, sys, tempfile
os.environ['OMP_NUM_THREADS'] = '1'
os.environ['OPENBLAS_NUM_THREADS'] = '1'
os.environ['MKL_NUM_THREADS'] = '1'
os.environ.setdefault('MPLCONFIGDIR', os.path.join(tempfile.gettempdir(), 'braze-predictive-matplotlib'))
MAX_BYTES = 32 * 1024 * 1024
MAX_ROWS = 50000

def matrix(value, width=None):
    import numpy as np
    if not isinstance(value,list) or not value or len(value)>MAX_ROWS:
        raise ValueError('Provide 1–50,000 matrix rows.')
    width = width or len(value[0])
    if width<1 or width>64 or any(not isinstance(row,list) or len(row)!=width or any(not isinstance(v,(int,float)) or not math.isfinite(v) for v in row) for row in value):
        raise ValueError('Invalid or non-finite feature matrix; at most 64 features.')
    return np.asarray(value,dtype=np.float64)

def labels(value,n):
    import numpy as np
    if not isinstance(value,list) or len(value)!=n or set(value)!={0,1} or min(value.count(0),value.count(1))<2:
        raise ValueError('Each dataset needs both classes with at least two samples per class.')
    return np.asarray(value,dtype=np.int32)

def main():
    import lightgbm as lgb
    payload = sys.stdin.buffer.read(MAX_BYTES+1)
    if len(payload)>MAX_BYTES: raise ValueError('JSON input exceeds the 32 MiB limit.')
    p=json.loads(payload)
    action=p.get('action')
    if action=='health': return {'engine':'lightgbm','version':lgb.__version__}
    if action=='train':
        x=matrix(p.get('trainX')); vx=matrix(p.get('validX'),x.shape[1])
        y=labels(p.get('trainY'),len(x)); vy=labels(p.get('validY'),len(vx))
        names=p.get('featureNames')
        if not isinstance(names,list) or len(names)!=x.shape[1] or any(not isinstance(n,str) or not n.replace('_','').isalnum() for n in names): raise ValueError('Invalid feature names.')
        params={'objective':'binary','boosting_type':'gbdt','metric':'binary_logloss','num_threads':1,'deterministic':True,'force_col_wise':True,'seed':2026,'feature_fraction_seed':2026,'bagging_seed':2026,'data_random_seed':2026,'learning_rate':0.08,'max_depth':5,'num_leaves':15,'min_data_in_leaf':max(2,min(20,len(x)//20)),'verbosity':-1}
        booster=lgb.train(params,lgb.Dataset(x,label=y,feature_name=names),num_boost_round=60)
        return {'engine':'lightgbm','version':lgb.__version__,'modelText':booster.model_to_string(),'validationPredictions':booster.predict(vx,num_threads=1).tolist(),'parameters':{**params,'num_boost_round':60},'importance':booster.feature_importance(importance_type='gain').tolist()}
    if action=='predict':
        text=p.get('modelText')
        if not isinstance(text,str) or len(text)>8*1024*1024 or not text.startswith('tree\nversion='):raise ValueError('Provide a LightGBM text model artifact.')
        booster=lgb.Booster(model_str=text)
        x=matrix(p.get('x'),booster.num_feature())
        return {'predictions':booster.predict(x,num_threads=1).tolist(),'engine':'lightgbm'}
    raise ValueError('Unsupported protocol action.')

if __name__=='__main__':
    try:
        print(json.dumps(main(),allow_nan=False,separators=(',',':')))
    except Exception as error:
        print(json.dumps({'error':str(error)[:1000]}),file=sys.stderr)
        sys.exit(1)
