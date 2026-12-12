// Run with node widget/test.cjs [path-to-feed]. Simulates Scriptable, not iOS layout.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor
const script = fs.readFileSync(path.join(__dirname, 'Daily Brief.js'), 'utf8')
const run = new AsyncFunction('api', 'const { Date, ListWidget, Font, LinearGradient, Color, FileManager, Request, Script, config, args, console } = api;\n' + script)
let links, clock, action, output, widget, preview
class Clock extends Date { constructor(...args){ super(...(args.length ? args : [clock])) } }
class Stack {
  addButton(text, options){ assert(options.id) }
  addStack(){ return new Stack() }
  centerAlignContent(){}
  layoutVertically(){}
  setPadding(){}
  addSpacer(){}
  addText(text){ if(this.url) links.set(text,this.url); output.push(text); return {} }
  presentLarge(){ preview = true }
}
class Font {
  static mediumSystemFont(){}
  static semiboldSystemFont(){}
  static boldSystemFont(){}
  static systemFont(){}
}
const files = new Map()
const fm = {documentsDirectory(){}, joinPath(_,name){return name}, fileExists:name=>files.has(name),
  writeString:(name,value)=>files.set(name,value), readString:name=>files.get(name)}
const interval = 45 * 60000
async function check(feed, slot, theme='', family='large'){
  if (feed) clock = Date.parse(feed.generated_at) + interval * slot
  links = new Map()
  output = []
  await run({
    Date: Clock, ListWidget: Stack, Font, LinearGradient: class {}, Color: class { constructor(hex){this.hex=hex} },
    FileManager:{local:()=>fm}, Request:class {loadJSON(){return feed}},
    Script:{setWidget(w){widget=w},complete(){}}, config:{widgetFamily:family,runsInApp:!family},
    args:{widgetParameter:theme, widgetAction:action}, console:{log(){}}
  })
  assert.equal(widget.backgroundGradient.colors[0].hex, theme==='light'?'#fffdf8':'#242426')
  assert(widget.refreshAfterDate > clock && widget.refreshAfterDate - clock <= interval)
  assert(output.every(s=>s && !/undefined|Invalid Date/.test(s)))
  if(feed) assert(output.at(-1).startsWith('Brief as of'), output.join(' '))
  return output
}
async function main(){
  const dir = path.join(__dirname,'../site')
  const records = path.join(__dirname,'../morning-brief/private')
  const archives = fs.existsSync(records) ? fs.readdirSync(records).filter(f=>f.endsWith('-facts.json')) : []
  const feedPath = process.argv[2] || path.join(dir,'latest.json')
  const outputDir = path.dirname(feedPath)
  const feed = JSON.parse(fs.readFileSync(feedPath))
  clock = Date.parse(feed.generated_at)
  assert((await check(null)).join(' ').includes('Couldn’t'))
  for (const [slot,name] of ['HIGHLIGHTS','ATLANTA','SPORTS','MARKETS','HEADLINES','TECH & AI','HIGHLIGHTS'].entries()){
    const result = await check(feed,slot)
    assert.equal(result[2],name)
    if(name === 'HIGHLIGHTS') assert.equal(result[4],feed.highlights[0].title)
    for(const item of [...feed.highlights,...feed.local_news,...feed.general_news,...feed.tech_ai]){
      if(result.includes(item.title) && (name==='HIGHLIGHTS')===feed.highlights.includes(item))
        assert.equal(links.get(item.title),'https://dailybrief.connerjamison.com/'+feed.date+'.html#'+item.target)
    }
    if (name === 'MARKETS' && fs.existsSync(path.join(outputDir,'index.html'))) {
      const config = JSON.parse(fs.readFileSync(path.join(__dirname,'../morning-brief/config.json')))
      assert.deepEqual(feed.market_watchlist.map(q=>q.symbol),config.market_watchlist.map(q=>q.symbol))
      const symbols = feed.market_watchlist.filter(q=>!q.error).map(q=>q.symbol)
      const page = fs.readFileSync(path.join(outputDir,'index.html'),'utf8')
      const emailPath = path.join(outputDir === dir ? records : outputDir,feed.date+'-brief.txt')
      assert.deepEqual([...page.matchAll(/class="ticker-top"><div><strong>([^<]+)/g)].map(m=>m[1]), symbols)
      if (fs.existsSync(emailPath)) {
        const marketText = fs.readFileSync(emailPath,'utf8').split('## Market Watchlist')[1].split('##')[0]
        assert.deepEqual([...marketText.matchAll(/^- [*][*]([^*]+)/gm)].map(m=>m[1]), symbols)
      } else console.log('Local email unavailable, skipped email comparison')
      assert.deepEqual(result.filter(text=>symbols.includes(text)),symbols)
    }
    const easternDay = timestamp => new Date(timestamp).toLocaleDateString('en-US',{timeZone:'America/New_York'})
    const stale = easternDay(clock) !== easternDay(Date.parse(feed.generated_at))
    assert.equal(widget.refreshAfterDate-clock, stale ? 15 * 60000 : interval)
    if(slot<5) console.log(result.slice(2,5).join(' | '))
  }
  for(const [id,name] of [["previous","TECH & AI"],["next","HIGHLIGHTS"],["next","ATLANTA"]]){
    action = {id}
    assert.equal((await check(null))[2],name)
  }
  action = null
  assert.equal((await check(feed,6))[2],"ATLANTA")
  files.delete("dailybrief-position.json")
  clock += interval
  assert.equal((await check(null))[2],'ATLANTA')
  assert(output[1].includes('Saved'))
  await check(feed,0,'light',null)
  assert(preview)
  files.clear()
  await check({...feed,sports:null},2,'','medium')
  assert.equal(output[2],'MARKETS')
  files.clear()
  const quotes = Array.from({length:8}, (_,i)=>({symbol:"TEST"+i,price:100+i,change_percent:i-4}))
  const markets = await check({...feed,market_watchlist:quotes},3)
  for (const quote of quotes) assert(markets.includes(quote.symbol))
  files.clear()
  for (const file of archives){
    const data = JSON.parse(fs.readFileSync(path.join(records,file)))
    for(let i=0;i<5;i++) await check(data,i)
  }
  console.log(archives.length,'archive days passed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
