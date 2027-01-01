// A turn has one complete reply and, sometimes, a context-specific second sentence.
// Pairing happens within one intent only. Slot values come from game evidence or a fixed vocabulary.
const lines = (first, second='') => [first.split('|'), second ? second.split('|') : []];
export const dialogue = {
  follow:lines(
    "I'm with you, {player}.|Lead the way.|On your six.|I'll follow your lead.|Right behind you.|Let's travel together.|You've got company.|I'll keep pace.|Ready when you are.|I'll take the rear.|Let's move out.|You pick the route.",
    "I'll leave you some room.|Call out if you need supplies.|Say 'stay here' if you want to scout ahead.|I'll stick to solid ground.|Let's watch each other's backs.|Give me a moment at sharp turns.|I'll keep an eye on our supplies.|If we get split up, send me your coordinates.|I've paused my expedition.|We can trade on the way."),
  stay:lines(
    "I'll wait here.|Holding this spot.|I'll stay put.|Go ahead, I'll stay here.|I'll keep this position.|This is our meeting point, then.|I'll take a breather here.|All right, I'll hold here.|I'll let you scout ahead.|I'll wait for your signal.|I'm staying nearby.|I'll park my boots here.",
    "Say 'follow me' when you're ready.|I can still pass you supplies.|Come back in one piece.|I'll defend myself if something gets close.|You can ask what I'm carrying.|Take your time.|Mind the way back.|I'll leave the mining to you for now.|Let me know when it's time to go."),
  solo:lines(
    "I'm heading back to my expedition.|I'll take it from here.|Going solo again.|Back to my own route.|Our paths split here.|Time to finish my expedition.|I'll pick up where I left off.|I'll continue on my own.|I'll get back to my supplies.|Back to the campaign for me.",
    "Call me if you want to team up again.|Good luck out there.|Thanks for the company.|Stay safe, {player}.|Mind the creepers.|See you on the trail.|Say 'Arthas, follow me' to regroup.|Keep a meal handy.|Until next time."),
  lost:lines(
    "I've lost track of you.|Where did you go?|You're outside my view.|I can't see you from here.|We've been separated.|I lost your trail.|Looks like we split up.|I can't tell where you are.|You're off my radar.|I need a new meeting point.|I'm waiting for a glimpse of you.|I can't follow you from here.",
    "Can you come closer?|Send 'Arthas, come to X Y Z' if you're nearby.|I'll hold here for a moment.|Are we in the same dimension?|Could you double back a little?|Try meeting me on solid ground.|I'll wait for your position.|Find me by asking 'Arthas, where are you?'|Let me know where to meet."),
  back:lines(
    "There you are!|Found you again.|We're back together.|I've got your position again.|Good to see you, {player}.|I can follow you again.|I've picked up your trail.|We're in range again.|There you are, partner.|Back in formation.",
    "Let's keep moving.|Thanks for waiting.|Ready to go?|I'll keep a little closer.|I'll cover the rear.|Mind the next turn.|I'll watch the path.|You lead from here.|Tell me if you need anything."),
  meet:lines(
    "I'll head toward that spot.|Let's meet there.|I'll try to reach that point.|I'll check the route to you.|I'll walk in that direction.|I've got the meeting point.|I'll start heading your way.|I'll look for a way over.|I'll try to close the gap.|I'll use those coordinates.",
    "Give me a little time.|I may need to go around obstacles.|I'm sticking to solid ground.|I'll follow you once I see you.|Try to stay nearby.|I'll stop if the trail runs out.|Keep an eye out for me.|I won't tunnel through your builds.|Stay in this dimension for now."),
  far:lines(
    "That's farther than I can walk on one call.|That's outside our meeting range.|That meeting point is too far away.|I need a closer waypoint.|Let's pick a nearer spot.|I can't use that location from here.|That's quite a trek.|We need a shorter leg first.|I can't reach that point in one go.|Let's split that trip up.",
    "Choose a spot within 128 blocks.|Send a closer set of coordinates.|Can we meet halfway?|Try somewhere in the same dimension.|Can you come back a bit?|Let's take it one section at a time.|Pick a nearby landmark.|A closer trail marker would help.|I'll follow once you're back in range."),
  blocked:lines(
    "I can't find a safe path.|The way ahead is blocked.|I'm stuck on this side.|I need another route.|I can't get through here safely.|I can't find good footing.|I'm having trouble reaching you.|That route is too risky for me.|I've run out of walkable ground.|I'm stopping short of that obstacle.|There's no clear way through.|I need a hand with the terrain.",
    "Can you show me another way?|Try a wider path.|Could you come back a few blocks?|A small staircase might help.|Can you make a safe crossing?|I won't dig through the wall.|Let's try a different angle.|I'll check again shortly.|Mind the drop if you come back.|Let's find a route we can both use."),
  help:lines(
    "Try 'Arthas, follow me' or 'Arthas, stay here'.|Say 'Arthas, give me 4 bread' to ask for food.|Ask 'Arthas, what do you need?' to help me out.|Try 'Arthas, gather 3 logs' near a tree.|Say 'Arthas, solo' to resume my campaign.|Ask 'Arthas, what can you spare?' for supplies.|Try 'Arthas, where are you?' if we get split up.|Say 'Arthas, cancel' to clear a request.|Try 'Arthas, come to 10 70 20' with your coordinates.|Say 'Arthas, quiet' to mute chatter.",
    "Start requests with my name.|Use 'Arthas, follow me' to team up first.|I can carry supplies both ways.|I can also tell a joke.|I only take orders from you.|I'll save enough supplies for emergencies.|I can answer in English.|Ask for help again for another tip.|You can ask how I'm doing, too."),
  hello:lines(
    "Hey, {player}!|Hello there.|Good to see you.|Hey, partner.|Hi, {player}.|Well met, traveler.|Hey there!|Hello, my friend.|I'm here.|Arthas here.|What's up?|Good to have you along.",
    "What's the plan?|What are we building today?|Need anything?|Want to team up?|Ready for an adventure?|How's your pack looking?|Where to next?|How's the trip going?|Anything I can help with?|I hope you brought snacks."),
  count:lines(
    "I've got {qty} in my pack.|I'm carrying {qty}.|I counted {qty}.|I have {qty} on me.|My total is {qty}.|I've got {qty} altogether.|I can see {qty} in my inventory.|My pack holds {qty} right now.|I'm traveling with {qty}.|That comes to {qty}.",
    "That's the full count.|I included my reserve.|Ask what I can spare if you need some.|I checked all my stacks.|Are we stocking up?|What are we making?|Do we need more?|Want to compare supplies?|I can check another item too."),
  none:lines(
    "I don't have any {item} in my pack.|I'm carrying no {item} right now.|No {item} in my inventory.|I'm out of {item}.|I checked my pack for {item} and came up empty.|I have no {item} on me.|I couldn't find {item} in my pack.|I'm traveling without any {item}.|My pack has no {item} in it.|I checked twice. No {item}.",
    "Do you have any?|We can look around.|Need a hand finding some?|Should we make a supply stop?|Let's check again later.|I can check another material.|Want to see what I do have?|It's worth keeping an eye out.|How's the rest of our gear?"),
  needFood:lines(
    "Could you spare {qty}?|I'm running low on food.|Any chance you have {qty} for me?|I'd like to pack {qty} for the road.|I need {qty} to restock.|Do you have {qty} to share?|My food supply is running short.|Can you pass me {qty}?|I could use {qty} for later.|I'd feel better with {qty} in reserve.",
    "Bread is easy to carry.|Cooked food would be great.|Keep enough for yourself.|I want to save enough for the next fight.|A little extra food goes a long way.|Drop it near me if you can.|We could cook something before moving on.|Even one bite helps.|I'll eat when I need to."),
  needFuel:lines(
    "I'm low on fuel. Could you spare {qty}?|I could use {qty} for smelting.|Could you pass me {qty} for the furnace?|I'm short of fuel for smelting.|Any spare {item} in your pack?|I could use {qty} to keep the furnace going.|Do you have {qty} for me?|I'm looking for {item} to burn.|I need a little more fuel.|I'd like {qty} for the next batch.",
    "I want to save our planks.|We can use it for cooking too.|A small amount will do.|I'll carry it for the next stop.|It'll help us process ore.|I'm happy to pick it up.|We could also make charcoal.|Keep a little for torches.|Can we stock up before moving on?"),
  needWood:lines(
    "I need {qty} for crafting.|Do you have {qty} to spare?|I could use {qty} for our next stop.|Could you bring me {qty}?|Can you pass me {qty} from your pack?|I'm looking for {item}.|I'm running short on {item}.|I'd like to carry {qty} in reserve.|We're a little short on wood. I need {qty}.|Have you got {qty} for me?",
    "It's good to have spare wood underground.|I like to keep crafting materials handy.|We can check the nearest trees.|Let's keep the workbench supplied.|Every little bit helps.|I can carry some for the next tool.|I'd rather save our wood for crafting.|Can you drop it close by?|We might need more handles soon."),
  needMetal:lines(
    "I'm short of {qty} for crafting.|I still need {qty} for my gear.|Can you spare {qty} for equipment?|Any chance you have {qty} already smelted?|I could use {qty} at the workbench.|I'm looking for {qty} to finish my gear.|Have you got {qty} in your pack?|I need {qty} for the next recipe.|Could you bring me {qty} from the furnace?|I'm missing {qty} for equipment.",
    "I've counted what I'm already wearing.|Even one ingot helps.|I want to finish gearing up.|I'll save it for crafting.|Keep what you need for your own gear.|We can split the smelting.|Drop it near me when it's convenient.|I'll carry the metal.|I can check again after we trade."),
  needRange:lines(
    "I could use {qty} for my kit.|I'm short on {item} for ranged combat.|Can you spare {qty} for the bow kit?|I'd like to pack {qty} before we head out.|Can you help me find {qty}?|I'm looking for {qty} to restock.|I need {qty} for my supplies.|Can you pass me {qty} from your inventory?|I'm missing {item} for my kit.|I'd appreciate {qty} for the trip.",
    "I'd like to be ready for distant targets.|A good supply helps in the End.|Let's prepare before the next fight.|We can split our supplies.|I'll keep it for the road.|Keep enough for your own bow.|I can pick it up when we're close.|A little will do for now.|We'll need a steady supply for the journey."),
  needBlocks:lines(
    "I'd like {qty} for building.|I'm short of spare {item}.|Can you pass me {qty} for the road?|I could use {qty} for a building reserve.|My pack could use {qty} for rough terrain.|Are you carrying {qty} to spare?|I need {qty} in my building supplies.|I'm looking for {qty} for my pack.|Could you drop {qty} for me?|I need {qty} before the next crossing.",
    "Let's keep a way back open.|I like to have a few blocks handy.|We might need a staircase.|I'll carry some of the weight.|I can pick them up when we're close.|Even a small stack helps.|Save a few for yourself.|We can check exposed stone nearby.|We may need some cover later."),
  need:lines(
    "Could we set aside {qty}?|I could use {qty}.|Could I get {qty} from you?|I'm looking for {qty}.|Any chance you have {qty}?|I'm short on {item}.|My pack could use {qty}.|Could you find {qty} for my pack?|Are you able to share {qty}?|I'd appreciate {qty}.|I need {qty} for the road.|Have you got any spare {item}?",
    "Drop it near my feet if you can.|Even a little would help.|Let me know if you have some.|Keep enough for yourself.|Press Q nearby if you can share.|I'll watch for a drop.|Only if you can spare it.|We can look together.|No rush if you're busy.|I can pick it up from the ground.|I'd be grateful."),
  ready:lines(
    "I've got what I need.|My supplies look good.|I'm all set for now.|I'm stocked up.|My pack is in good shape.|Nothing urgent on my list.|I've got enough for now.|I'm good, thanks.|No shortages right now.|I've covered the basics.",
    "How about you?|Thanks for checking.|Keep your supplies handy.|We can keep moving.|Let me know what you need.|I'll speak up if that changes.|Save the rest for later.|What should we do next?|That gives us some breathing room."),
  stock:lines(
    "I can spare {stock}.|I've got {stock} to share.|You can have {stock}.|I have these extras — {stock}.|Here's what I can give you — {stock}.|My spare supplies include {stock}.|There's room to share {stock}.|I've put aside {stock} for you.|I can offer {stock}.|I've counted {stock} above my reserve.",
    "What would you like?|Ask for one item at a time.|Tell me the amount.|Let's trade on level ground.|Stand close when you're ready.|Say 'give me' followed by a quantity and item.|I can drop some for you.|Which do you need first?|I'll keep enough for the road."),
  empty:lines(
    "I don't have any spare supplies yet.|I'm down to essentials.|I need to keep what I'm carrying.|There's nothing extra in my pack.|My supplies are tight.|I can't spare anything right now.|I have no surplus to share.|I'm traveling light.|I've got very little to work with.|Nothing to pass over yet.",
    "Let's gather some more.|Try asking for nearby logs.|We can stock up together.|I can gather stone with a pickaxe.|Ask me again after we gather a bit.|Let's check the area for resources.|I'll keep looking when we travel.|We could use a supply stop.|I can still follow you."),
  status:lines(
    "I'm {mode} with {hp}/20 health and {food}/20 food.|I'm {mode}. Health {hp}/20, food {food}/20.|I'm {mode}, {player}. I've got {hp} health and {food} food.|Right now I'm {mode}. Health {hp}, hunger bar {food}.|I'm still {mode}. I've got {hp}/20 health and {food}/20 food.|I'm here, {mode}. My bars read {hp} health and {food} food.|I'm {mode}. My health is {hp}/20 and my food is {food}/20.|For now I'm {mode}. I've got {hp} health points and {food} food points.|Reporting in! I'm {mode}, health {hp}/20, food {food}/20.|I'm {mode} at the moment. My health is {hp} and my food bar is at {food}.",
    "How are you doing?|Anything you need?|What's next?|Want to check supplies?|Let me know if we should stop.|Do you need a hand?|How's your pack looking?|Should we stock up?|How about you?"),
  private:lines(
    "I'll keep my coordinates private around other players.|Other players can see this chat, so I'll keep my position private.|I won't post my location in a crowd.|I'll save the coordinates for when we're alone.|Let's keep our position out of public chat.|I'd rather keep our location between us.|I'm keeping our coordinates off the public channel.|Other players are here, so I'll keep my location to myself."),
  distance:lines(
    "We're about {gap} apart.|I make it roughly {gap} between us.|I'm around {gap} away.|The gap is about {gap}.|I'm roughly {gap} from you.|I count about {gap} between us.|From here it's about {gap} to you.|We're separated by roughly {gap}.|My estimate is {gap}.|Looks like {gap} between us.",
    "That's in a straight line.|The walking route might be longer.|That includes the height difference.|I can see your position.|I can check again after we move.|Call out if we need to regroup.|That's from my current position.|Which way are we headed?|Tell me if you want me to wait."),
  dayTime:lines(
    "It's {time} by the Overworld clock.|Overworld time is {time}.|The clock reads {time} in the Overworld.|It's {time} in the Overworld.|I'm getting {time} from the world clock.|The time up top is {time}.|I make it {time} in the Overworld.|World time is {time}.|My clock shows {time}.|We're at {time} on the Overworld clock.",
    "There's daylight up there.|Good time to check our route.|We can use the daylight.|We should keep an eye on sunset.|Have we got plans for tonight?|Let's check our food before dark.|We can plan our next stop.|Got a bed for later?|I'll keep track of nightfall."),
  nightTime:lines(
    "It's {time} and nighttime in the Overworld.|The Overworld is dark now, around {time}.|It's night up top, {time}.|It's {time} on the night shift.|Overworld time is {time}, after sunset.|My clock shows {time}. It's night.|It's nighttime outside at {time}.|It's about {time} on a dark Overworld night.|The clock reads {time}. The sun's down.|It's night in the Overworld. The time is {time}.",
    "Got a place to rest?|Keep a light handy.|We can wait until dawn.|Watch the shadows outside.|Might be worth checking our beds.|A good time to sort supplies.|We'll have daylight again soon enough.|Let's be careful out in the open.|Keep some food nearby."),
  noClock:lines("I haven't received the world time yet.|I'm waiting for the clock to update.|I can't read the time right now.|I don't have a reliable time reading yet.|I haven't seen the latest world clock."),
  location:lines(
    "I'm at {where}.|You'll find me at {where}.|My coordinates are {where}.|I'm near {where}.|Look for me around {where}.|My last reading was {where}.|I'm standing near {where}.|Check around {where}.|I'm over at {where}.|My position is {where}.",
    "That's X, Y, then Z.|Let me know where to meet you.|Watch the height when you get close.|Are you nearby?|Check that we're in the same dimension.|You can send me a meeting point.|Take the safe way over.|Mind the terrain.|Ask again if we move."),
  offer:lines(
    "I can pass you {qty}.|I've got {qty} for you.|I can share {qty}.|I can give you {qty} from my pack.|I can spare {qty} right now.|I'll bring you {qty}.|I can hand over {qty}.|I've got room to share {qty}.|I can part with {qty}.|I'll set aside {qty} for you.",
    "Let's stand a couple of blocks apart.|Give me a moment to line up.|Wait on level ground.|Hold still for the handoff.|Let's find a clear spot.|Leave a little space between us.|I'll toss it your way.|Check your pack for space.|Make sure you have room to pick it up."),
  gather:lines(
    "I'll look for {item} nearby.|I'll try to gather {qty}.|I'll check the area for {item}.|I'll see what I can find for you.|I'll search around here for {item}.|I'll work on getting {qty}.|I'll see if we can collect {qty}.|I'll try to get that {item} for you.|I'll check for a safe source of {item}.|I'll give it a try, {player}.",
    "Stay close while I work.|I won't stray far.|I'll leave buildings alone.|I need solid ground under us.|Keep an eye out for trouble.|I may need to restock my own pack first.|I'll stop if we move away.|Tell me to cancel if you change your mind.|I'll take one block at a time."),
  noSource:lines(
    "I couldn't get enough {item} here.|I'm short of {item} for that request.|I can't finish gathering {item} here.|I couldn't fill your request for {item}.|I didn't find enough safe {item} nearby.|I need a better spot to gather {item}.|That gathering run came up short.|There's no good way to finish that job here.|I can't gather enough {item} at this spot.|I need a different source of {item}.",
    "Let's try another spot.|Ask again when we move.|We may need better tools.|I'll get back to you now.|Can we check somewhere more open?|I won't risk digging under us.|Let's find an exposed source.|We can try a smaller amount next time.|Let's keep the ground under our feet."),
  low:lines(
    "I can't spare any {item} right now.|I can't give away any more {item}.|I've got no extra {item}.|I don't have {item} to give away.|I can't share {item} yet.|There isn't enough spare {item} in my pack.|I don't have any {item} set aside.|I'm out of spare {item}.|I have no {item} available to share.|My supply of {item} is too low.",
    "Ask what I can spare.|Let's gather some more.|I need to keep my survival supplies.|Maybe we can find some nearby.|We can stock up together.|I'll help if I can.|Can we try another material?|I'm happy to share something else.|Check with me after a supply run."),
  closer:lines(
    "Can we get a little closer?|I need a clear throw.|I can't pass you the {item} from here.|Let's find room for the handoff.|Could you stand in front of me?|Let's move somewhere safe to trade.|I need a clearer spot to share {item}.|Can we line up for the drop?|Let's make this an easy catch.|I don't want to lose your supplies.",
    "Stand two or three blocks away.|Give me a clear line to your feet.|Let's get some level ground between us.|Stay clear of the edge.|Let's step away from other players first.|Keep the landing spot clear.|I can wait a little.|Try standing still nearby.|Stay away from lava and water."),
  dropped:lines(
    "I dropped {qty}.|I've tossed you {qty}.|I just put down {qty}.|There's {item} on the ground for you.|I sent {qty} your way.|I've dropped {qty} for you.|I just tossed out {qty}.|I let go of {qty}.|I put {qty} down by you.|I threw {qty} in your direction.|I dropped the {item} nearby.|I set down {qty}.",
    "Did you get it?|Check your inventory.|Walk over the drop.|Make sure you have room.|Grab it when you can.|I'll leave it for you.|Take a look by your feet.|Let me know if you need more.|Don't leave it behind.|It's yours to pick up."),
  failed:lines(
    "I couldn't confirm that handoff.|Something interrupted the trade.|I lost track of the drop.|The exchange didn't finish cleanly.|I'm unsure how much got through.|The handoff was interrupted.|I stopped partway through the exchange.|I'm missing confirmation for that trade.|I couldn't finish passing that over.|The transfer didn't go as planned.",
    "Please check your inventory.|I won't repeat it automatically.|Can you check the ground?|Ask again for whatever is missing.|Let's count before we retry.|Make sure there's room in your pack.|I'll hold off on another throw.|We'll try again when it's clear.|Let's check our supplies first."),
  gift:lines(
    "I'll watch for your drop.|Ready to pick it up.|I'm ready when you are.|You can toss it over.|I'll look for it by our feet.|I'm watching the ground.|I'll keep an eye out for it.|I'm ready for a handoff.|Let's give it a try.|I'll try to pick it up.",
    "Press Q with the item selected.|Drop it close to me.|Let's stand on level ground.|Keep some for yourself.|Try to aim at my feet.|I'll let you know when I get it.|Watch out for gaps in the floor.|We can share the load.|Thanks for offering."),
  received:lines(
    "Got {qty}, thanks!|Thanks, I picked up {qty}.|The {item} made it into my pack.|I've picked up {qty}.|I got the {item}!|Thanks for the {item}.|That's {qty} in my inventory.|I've got {qty} now, thanks.|I caught the {item}.|I picked up your drop of {qty}.|I collected {qty}, {player}.|I've got the {item} safely packed.",
    "That helps a lot.|Much appreciated.|I'll put it to good use.|One less thing to worry about.|Nice teamwork.|We're better prepared now.|That'll come in handy.|You're a lifesaver.|Glad we're sharing the load.|I'll carry it from here."),
  full:lines(
    "My pack is full.|I can't fit that in my inventory.|I'm out of space.|I have no free slot for that.|I need room in my pack.|I'm carrying too much.|I can't pick up anything else right now.|I need to make some space.|There's no room for that stack.|My inventory is packed.",
    "Keep it for now.|Ask me what I can spare.|Can you carry it a little longer?|Don't drop it yet.|We can share some of my supplies first.|Let's make a little room.|Hold on to it for a moment.|I can pass you some building materials if I have extras.|We'll need to sort our supplies."),
  cancel:lines(
    "Request cleared.|I'll leave that job for now.|All right, I've called it off.|I've put that request aside.|I'll stop working on that.|Consider it canceled.|No more work on that request.|I'll leave it there.|I'll forget that request.|I've cleared the task.",
    "What's next?|Let me know if you change your mind.|We can come back to it later.|Ready for another request.|You can ask for something else.|Thanks for letting me know.|I'll keep the rest of my supplies.|I'll wait for your next call.|We can take our time."),
  thanks:lines(
    "You're welcome!|Any time, {player}.|Happy to help.|Of course.|No problem, partner.|Glad I could help.|That's what teammates are for.|You got it.|My pleasure.|Don't mention it.|Always happy to lend a hand.|We've got each other's backs.",
    "What else do we need?|Let's keep going.|Save some for a rainy day.|May our tools last a little longer.|Let's make it count.|I appreciate the company.|We're a good team.|Let me know how it goes.|We've got a long road ahead.|What's our next stop?"),
  quiet:lines("Going quiet.|I'll keep it down.|Quiet mode on.|I'll save my breath.|I'll cut the chatter.|I'll give you some quiet.|I'll keep the chat clear.|I'll stay quiet now.",
    "Say 'Arthas, talk again' to hear me.|I'm still listening.|Your instructions still work.|You can still call for supplies.|I'll keep an eye on you."),
  talk:lines("I'm back on chat.|You can hear me again.|Quiet mode off.|Back to talking!|All right, I'll speak up.|I'm here, {player}.|Good to talk again.|I'll speak up when it matters.|I've got my voice back.|I'm listening.",
    "What do you need?|Ask me for a status report.|Let's get moving.|How's it going?|What's next?|Thanks for the signal.|Want to check our supplies?|I'll let you know if I'm short on anything.|Need a hand?"),
  unknown:lines(
    "I didn't catch that.|Could you say that another way?|I'm not sure what you mean.|I'm not sure how to do that.|That request is new to me.|I couldn't work out that request.|What would you like me to do?|I need a simpler request.|Can you rephrase that?|I don't know that instruction.",
    "Try 'Arthas, help'.|Try 'Arthas, follow me'.|Ask 'Arthas, what can you spare?'|Try 'Arthas, give me 2 bread'.|Ask for one thing at a time.|Try 'Arthas, what do you need?'|Use a number from 1 to 64 for supplies.|I can follow, wait, gather or trade.|Try 'Arthas, status'."),
  danger:lines(
    "Watch out for {mob}!|Heads up, I see {mob}.|Stay sharp, there's {mob} nearby.|We've got company — {mob}.|Look out, {mob} is close.|I spotted {mob}.|Mind that threat — {mob}.|There's {mob} near us!|Keep an eye on {mob}.|Careful, I see {mob}.|We've got {mob} nearby.|I can see {mob} from here.",
    "Keep your shield handy.|Let's stay together.|Watch your footing.|Stay out of the open.|Let's find some cover.|Keep an escape route open.|Trading can wait.|Make sure you've got room to move.|Don't get cornered.|Check behind you, too."),
  hurt:lines(
    "I'm hurt, {player}.|I'm down to {hp}/20 health.|That took a chunk out of me.|I need a moment to recover.|I'm low on health.|I've only got {hp} health left.|I could use a breather.|My health is at {hp}/20.|I'm in rough shape.|I need cover for a moment.",
    "Let's avoid another fight.|Can you cover me?|Let's get somewhere safe.|Give me a little space to recover.|Can we slow down?|I'll eat if I can.|Let's back away from trouble.|Keep an eye on the ground.|Can we find some shelter?"),
  guard:lines(
    "I'll watch for trouble.|I've got my eyes open.|I'll stay alert.|I'll keep watch.|I'll watch the approach.|I'll keep an eye out.|I'm looking for threats.|I'll keep my guard up.|I'm watching our surroundings.|I'll watch our backs.",
    "Stay within sight.|Keep an exit open.|Take care of yourself, too.|Don't get surrounded.|Let's stick together.|Check your armor.|Remember to eat if you need to.|Get behind cover if you can.|Call me if you need food."),
  dark:lines(
    "Night's setting in.|It's dark out.|Looks like another night on the trail.|The sun's down.|We've got a dark stretch ahead.|Night travel takes a little more care.|It's nighttime, {player}.|We've reached the night shift.|It's getting hard to see out here.|Time to watch the shadows.",
    "Let's keep close.|Got any torches?|Keep your shield handy.|We could look for shelter.|Watch for skeletons.|A bed might be useful.|Stay away from ledges.|Keep an ear out for spiders.|Let's avoid open ground.|Save some food for the morning."),
  day:lines(
    "Daylight again.|Morning, {player}.|The sun's coming up.|It's a new day.|We made it to morning.|Good morning, partner.|Another day on the trail.|There's light outside again.|Time for the morning shift.|It's morning already.",
    "Shall we check supplies?|Let's make the daylight count.|Watch for creepers in the shade.|Where should we head next?|Good time for a supply run.|We can cover some ground now.|A little breakfast wouldn't hurt.|Let's check our tools.|What are we looking for today?"),
  mine:lines(
    "We're deep underground.|Long way up from here.|We're well below the surface.|That's a lot of rock overhead.|We've gone pretty deep.|We're in the depths now.|We're a fair way below ground.|We're down among the deep caves.|It's a long climb back to daylight.|There's plenty of stone above us.",
    "Mark the way back.|Save a few torches for the return trip.|Keep a water bucket ready.|Let's watch for lava pockets.|Check the floor before mining.|Leave a staircase out.|Watch for gravel overhead.|Can you still find the way out?|Let's keep the exit in sight."),
  nether:lines(
    "The Nether always feels a little too warm.|Here we are in the Nether.|That's quite a change of scenery.|We're on the hot side of the portal.|This place keeps us on our toes.|We're traveling through the Nether.|Welcome to the heat, partner.|It's a long way from the Overworld.|No rain to worry about here.|This isn't a place to lose the trail.",
    "Mark the portal before we head out.|Keep gold armor on around piglins.|Watch the ceiling for lava.|Let's avoid narrow bridges.|Keep an ear out for ghasts.|Save some sturdy blocks for cover.|Leave the beds packed away.|Water won't save us from a fall here.|Let's stick to the wider paths."),
  end:lines(
    "We're in the End.|That's a lot of empty space.|This island is a long way from home.|The End always feels too quiet.|It's just us and the void out here.|The ground ends rather suddenly here.|This is the End, partner.|Quite a view from the island.|Falling here would be a long trip.|There's no bottom to that drop.",
    "Keep away from the edge.|Don't stare at the endermen.|Save a pearl for emergencies.|Give yourself room to dodge.|Watch for dragon breath.|Keep a water bucket ready.|Make sure you have solid ground behind you.|Keep an eye on the sky.|Let's stick to open ground."),
  travel:lines(
    "We've covered some ground.|We're making good distance.|We've come a long way together.|We've put a few blocks behind us.|That's a fair bit of walking.|Our boots are getting a workout.|Quite a trek so far.|We've been on the move for a while.|That was a good stretch of trail.|We're getting our steps in.",
    "How's your food bar?|Do we need to restock?|I hope you remember the way home.|Should we mark the route?|Let me know if we should stop.|What's our next landmark?|We can take a break if you like.|Want to check our supplies?|I wonder what's over the next hill.|Remember to check your tools."),
  advice:lines(
    "I'd start by checking our food.|Let's leave a way back wherever we go.|I like to keep a few logs in reserve.|A spare pickaxe can save a long walk.|Torches make good trail markers.|Let's keep the ground under our feet.|I'd keep a stack of blocks handy.|A shield is worth the iron.|I'd mark our base before a long trip.|Never underestimate a good staircase.|Check your gear before a fight.|A bucket takes very little room.",
    "What's our plan?|Want to check my supplies?|We can prepare together.|No need to rush.|I'll help where I can.|You pick the next stop.|How's your pack looking?|Where are we going next?|Let's stay close.|We can share the work."),
  joke:lines(
    "My favorite exercise is running out of inventory space.|I tried to organize my chest. Now I have three disorganized chests.|I've got a great joke about gravel. Give it a second to land.|I asked the furnace for advice. It told me to cool down.|I started a staircase to the sky. It has its ups and downs.|I named my pickaxe Patience. I'm wearing it thin.|I tried to race a skeleton. It had a head start and no lungs to worry about.|I found a shortcut. It only adds about two hills.|My last mining trip was a success. I went looking for stone.|I was going to tell you a torch joke, but it's a bit dim.|My compass and I agree. Home is definitely somewhere.|I was saving that last potato for an emergency. Then I got hungry.|I once made a map of a cave. It was a very detailed drawing of darkness.|The sheep said it wanted a haircut. I may have overdone it.|My new boots have excellent grip. They keep finding mud.|I packed light today. Just two stacks of torches.|I asked a villager for directions. Apparently we go hmm, then hmm.|I can carry a hill in my pockets, but one more flower is too much.|I took a good look at the void. It was a short review. Nothing there.|I only dig straight down in my nightmares.|My favorite building material is whatever I have a full stack of.|I built a house out of sand. The basement was a surprise.|My plan was foolproof until I met the first tree.|I put a stick in an empty chest. Now there's a little structure to my storage.|I tried to befriend a cactus. We're keeping our distance.|That chicken looks like it knows where all the diamonds are.|I tried fishing in a puddle. I caught a lot of reflections.|I used to be afraid of caves. Then I saw the price of iron.|The best part of a mountain hike is deciding which side to go around.|I made a door for my cave. Now it's real estate.|I brought a ladder to the mine. I'm hoping for a promotion.|A creeper offered to help remodel my base. I declined."),
};

// Shuffle both decks, then rotate the second by one on each pass through the first.
// Every pair appears once per cycle, including replies without a follow-up.
export function createCompanionVoice(random=Math.random){
  const states=new Map();
  const shuffle=items=>{
    const out=[...items];
    for(let i=out.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1));
      [out[i],out[j]]=[out[j],out[i]];
    }
    return out;
  };
  return (kind,fields={})=>{
    const [first,second]=dialogue[kind];
    if(!states.has(kind))states.set(kind,{a:shuffle(first),b:shuffle(['',...second]),n:0});
    const state=states.get(kind);
    const {a,b,n}=state;
    const i=n%a.length, j=(i+Math.floor(n/a.length))%b.length;
    state.n=(n+1)%(a.length*b.length);
    return (a[i]+(b[j]?' '+b[j]:'')).replace(/\{(\w+)\}/g,(_,key)=>fields[key]);
  };
}
