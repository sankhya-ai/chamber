import numpy as np, wave
from scipy.signal import lfilter
SR=44100;DUR=31.0;N=int(SR*DUR);rng=np.random.default_rng(7)
L=np.zeros(N);R=np.zeros(N)
def add(sig,t,pan=0.0,g=1.0):
    i=int(t*SR)
    if i>=N or i<0:return
    s=sig[:N-i]*g
    L[i:i+len(s)]+=s*(1-max(0,pan));R[i:i+len(s)]+=s*(1+min(0,pan))
tt_=lambda d:np.arange(int(d*SR))/SR
def lp(x,fc):a=np.exp(-2*np.pi*fc/SR);return lfilter([1-a],[1,-a],x)
def hp(x,fc):return x-lp(x,fc)
def noise(d):return rng.standard_normal(int(d*SR))
mf=lambda m:440*2**((m-69)/12)
def kick(g=1):t=tt_(0.3);f=50+120*np.exp(-t*30);return np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*10)*g
def clap(g=1):t=tt_(0.2);return hp(noise(0.2),1200)*np.exp(-t*28)*0.5*g
def hat(g=1):t=tt_(0.05);return hp(noise(0.05),8000)*np.exp(-t*80)*0.3*g
def tick(g=1):t=tt_(0.04);return np.sin(2*np.pi*1800*t)*np.exp(-t*120)*0.3*g
def bass(m,d,g=1):t=tt_(d);f=mf(m);return (np.sin(2*np.pi*f*t)+0.25*np.sin(4*np.pi*f*t))*np.minimum(1,t/0.01)*np.exp(-t*3)*0.5*g
def pluck(m,d=0.4,g=1):t=tt_(d);f=mf(m);s=np.sign(np.sin(2*np.pi*f*t))*0.3+np.sin(2*np.pi*f*t);return lp(s,3000)*np.exp(-t*9)*0.22*g
def bleep(m,d=0.18,g=1):t=tt_(d);f=mf(m);return np.sin(2*np.pi*f*t)*np.exp(-t*14)*0.3*g
def bell(m,g=1):t=tt_(1.4);f=mf(m);return sum(np.sin(2*np.pi*f*k*t)*np.exp(-t*(3+k)) /k for k in(1,2.76,5.4))*0.25*g
def pad(m,d,g=1):t=tt_(d);f=mf(m);s=sum(np.sin(2*np.pi*f*(1+0.004*k)*t+k) for k in(-2,-1,0,1,2));return s*np.minimum(1,t/0.5)*np.minimum(1,(d-t)/0.6)*0.05*g
def riser(d,g=1):t=tt_(d);n=noise(d);return lp(n,3000)*(t/d)**2*0.35*g
def boom(g=1):t=tt_(1.2);return np.sin(2*np.pi*np.cumsum(40+60*np.exp(-t*6))/SR)*np.exp(-t*3)*g
B=0.5
# 0-10.4 tense: pad, ticks, pings, relay whooshes
add(pad(45,10.6),0,0,1.0)
for i in range(20):add(tick(),i*0.5,0,0.5)
for k,t in enumerate(np.arange(0,10.4,0.5)):
    add(hat(0.4),t+0.25,0.2)
for t in(3.1,8.3):add(bell(96,0.8),t)
for t in(4.4,6.0,7.2):add(riser(0.5),t,0,0.6)
for t in(5.4,7.0):add(bleep(88,0.15,0.9),t,0.4)
for t in(3.3,5.2,8.3):add(bleep(60,0.2,1.0),t)
for k,m in enumerate([67,64,60,55]):add(pluck(m,0.5,0.8),9.4+k*0.25,0,1)
add(riser(0.9),9.6,0,1.1)
# 9.6 drop
add(boom(0.9),10.5);add(kick(),10.5);add(clap(),10.5)
prog=[[60,64,67],[57,60,64],[53,57,60],[55,59,62]]
t=10.5;bar=0
while t<26.4-1e-6:
    ch=prog[bar%4];bt=t
    for j in range(8):
        tj=bt+j*B/2
        if tj>=26.4:break
        add(hat(0.8 if j%2 else 0.5),tj,0.25)
        add(pluck(ch[j%3]+12,0.3,0.9),tj,-0.25)
    for j in range(4):
        tj=bt+j*B
        if tj>=26.4:break
        add(kick(0.8),tj)
        if j%2==1:add(clap(0.8),tj,0.1)
        add(bass(ch[0]-24,0.45),tj+ (0 if j%2==0 else 0.0))
    add(pad(ch[0]+12,2.0),bt,0,1)
    t+=2.0;bar+=1
# envelopes
for a,b in((13.0,14.2),(14.8,16.0),(16.3,17.2)):
    add(bleep(88,0.15,1.0),a,0.5);add(bleep(95,0.2,1.0),b-0.1,-0.5)
add(bleep(100,0.2),14.1,-0.5)
# bell + pops + contract chips
add(bell(84,1.0),17.0);
for t,m in((17.4,79),(17.7,83),(18.4,88),(19.1,84),(19.8,81)):add(bleep(m,0.25,0.9),t)
# UI whoosh
add(riser(0.45),21.1);add(clap(),21.6)
# end
add(boom(0.7),26.4);add(kick(),26.4)
for k,m in enumerate([72,76,79,84]):add(pluck(m,0.7,1.0),26.4+k*0.25)
add(pad(60,3.5,1.3),26.4);add(pad(67,3.5,1.0),26.4);add(bell(96,0.8),27.6)
# fade out
f=np.minimum(1,(DUR-np.arange(N)/SR)/1.0);L*=f;R*=f
m=max(abs(L).max(),abs(R).max());L/=m;R/=m
w=wave.open('chamber.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR)
w.writeframes((np.stack([L,R],1)*0.9*32767).astype('<i2').tobytes());w.close()
print('ok')
