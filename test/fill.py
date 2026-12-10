import openpyxl, random, json, sys
random.seed(int(sys.argv[3]))
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['Inmatning']; be = wb['Beräkning']
for col in range(3,17): ws.cell(7,col).value=None
fks=[0.55,0.6,0.65,0.7]
fk={a:random.randint(1,4) for a in 'TGBL'}
for a,c in zip('TGBL',['AC4','AC5','AC6','AC7']): be[c]=fk[a]
data={'fk':{a:fks[fk[a]-1] for a in 'TGBL'},'avd':[]}
for k in range(8):
    r0=7+16*k; ytor=[]
    n=random.randint(1,12)
    for i in range(12):
        r=r0+i
        y={'ga':{},'h':{},'d':{},'si':'','alder':''}
        if i<n:
            for j,a in enumerate('TGBL'):
                if random.random()<0.6:
                    ga=random.randint(0,30); h=round(random.uniform(2,38),1); d=random.randint(6,45)
                    if random.random()<0.1: h=None
                    if random.random()<0.1: d=None
                    if random.random()<0.15: ga=None
                    if ga is not None: ws.cell(r,3+j,ga)
                    if h is not None: ws.cell(r,7+j,h)
                    if d is not None: ws.cell(r,11+j,d)
                    y['ga'][a]=ga if ga is not None else ''; y['h'][a]=h if h is not None else ''; y['d'][a]=d if d is not None else ''
                else:
                    y['ga'][a]='';y['h'][a]='';y['d'][a]=''
            if random.random()<0.5: v=random.randint(16,32); ws.cell(r,15,v); y['si']=v
            if random.random()<0.5: v=random.randint(20,120); ws.cell(r,16,v); y['alder']=v
        else:
            for a in 'TGBL': y['ga'][a]='';y['h'][a]='';y['d'][a]=''
        ytor.append(y)
    data['avd'].append({'ytor':ytor})
wb.save(sys.argv[2])
json.dump(data,open(sys.argv[2]+'.json','w'))
