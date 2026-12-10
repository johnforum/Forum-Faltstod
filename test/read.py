import openpyxl, json, sys
wb = openpyxl.load_workbook(sys.argv[1], data_only=True); be=wb['Beräkning']
out=[]
for k in range(8):
    r=15+15*k
    g=lambda c: be[f'{c}{r}'].value
    out.append({'volym':g('O'),'sum':[g(c) for c in 'KLMN'],'andel':[g(c) for c in 'PQRS'],'diam':[g(c) for c in 'TUVW'],'alder':g('X'),'si':g('Y')})
print(json.dumps(out))
