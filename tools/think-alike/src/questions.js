// The questions of Think Alike. Each side is 'picture|name|what the game says when you pick it|kind'.
// Kinds: c cosy, b bold, s silly, n neat. They only choose the fun card at the end.
//
// ADD NEW QUESTIONS AT THE END ONLY. Links people already sent draw from the first `SETS[version]` questions, so
// moving, removing or swapping one would change a game that is already in somebody's messages. After adding some, add
// the new total to the end of SETS: new games use it, old links keep the old one.
export const SETS = Object.freeze([60]);

const LINES = [
  ['🍕|Pizza|Extra cheese!|s', '🍣|Sushi|Fancy!|n'],
  ['🐶|Dog|Good human!|s', '🐱|Cat|The cat allows it|n'],
  ['🌅|Early bird|Already up!|n', '🦉|Night owl|Who needs sleep?|b'],
  ['🏖️|Beach|Sand everywhere!|c', '🏔️|Mountains|To the top!|b'],
  ['🍫|Chocolate|Obviously|c', '🍓|Strawberries|So fresh!|n'],
  ['🦸|Fly|Up you go!|b', '👻|Be invisible|Sneaky!|s'],
  ['☕|Coffee|Wide awake!|b', '🍵|Tea|Pinkies up|c'],
  ['🎢|Roller coaster|Hands up!|b', '🎠|Merry-go-round|Round we go!|s'],
  ['📚|Read the book|Smarty!|n', '🎬|See the film|Pass the popcorn|c'],
  ['🦖|Pet dinosaur|What could go wrong?|b', '🦄|Pet unicorn|Glitter everywhere|s'],
  ['❄️|Snow day|Snowball!|c', '☀️|Heat wave|Sizzling!|b'],
  ['🍟|Fries|Hands off mine!|s', '🥗|Salad|Look at you!|n'],
  ['🚀|Go to space|Lift off!|b', '🌊|Go to the deep sea|Glub glub|s'],
  ['🎤|Sing|Loudly, please|b', '💃|Dance|Nice moves!|s'],
  ['🛁|Bath|With bubbles|c', '🚿|Shower|Quick and done|n'],
  ['🏕️|Tent|Watch for bears|b', '🏨|Hotel|Room service!|c'],
  ['🍦|Ice cream|Two scoops!|s', '🎂|Cake|The corner piece|c'],
  ['🤖|Robot helper|Beep boop|n', '🧞|Three wishes|Choose wisely|s'],
  ['🌶️|Spicy|My tongue!|b', '🍯|Sweet|Aww, honey|c'],
  ['🎮|Video games|One more level|s', '🎲|Board games|Who hid the dice?|c'],
  ['🗿|See the past|Say hi to the cavemen|c', '🛸|See the future|Any spoilers?|b'],
  ['🥞|Pancakes|Stack them high|c', '🍳|Eggs|Sunny side up|n'],
  ['🐼|Panda|Naps all day|c', '🐧|Penguin|Always dressed up|n'],
  ['🎸|Guitar|Rock on!|b', '🎹|Piano|So classy|n'],
  ['🏰|Castle|Your majesty!|b', '🏡|Cottage|Kettle is on|c'],
  ['🍔|Burger|Messy fingers|s', '🌮|Taco|Crunch!|b'],
  ['🧹|Tidy desk|Everything in its place|n', '🌪️|Messy desk|I know where it is!|s'],
  ['🚲|Bike|Ring ring!|n', '🛹|Skateboard|Watch this!|b'],
  ['🧙|Wizard|You shall pass|s', '🥷|Ninja|Where did you go?|b'],
  ['🌧️|Rainy day|Blanket time|c', '⛅|Windy day|Hold your hat!|b'],
  ['🍿|Salty|Crunchy!|b', '🍩|Sugary|Sprinkles!|s'],
  ['🗺️|Plan the trip|Got the list?|n', '🧭|Get lost|Adventure!|b'],
  ['📞|Call|Hellooo?|b', '💬|Text|Typing...|c'],
  ['🦈|Swim with sharks|You first!|b', '🐝|Hold a beehive|Bzzz!|s'],
  ['🧦|Warm socks|Toasty toes|c', '🩴|Sandals|Free the toes!|s'],
  ['🍎|Apple|Doctor who?|n', '🍌|Banana|Going bananas|s'],
  ['🎨|Paint|A masterpiece!|s', '🧩|Puzzle|Where is that piece?|n'],
  ['🐉|Ride a dragon|Hold on tight!|b', '🐘|Ride an elephant|Slow and grand|c'],
  ['🌃|Big city|So many lights|b', '🌾|Quiet farm|Moo!|c'],
  ['🧀|Cheese|Say it!|c', '🥜|Peanut butter|Stuck to the roof|s'],
  ['😂|Super funny|Ha!|s', '🧠|Super smart|Big brain|n'],
  ['🎁|Give a gift|What a star!|c', '🎉|Throw a party|I am invited, right?|b'],
  ['🐙|Eight arms|So many hugs|s', '🦒|Long neck|How is the view?|n'],
  ['🥤|Cold drink|Brain freeze!|b', '🍲|Hot soup|Mmm, warm|c'],
  ['🏃|Always run|Zoom!|b', '🦥|Always slow|No rush...|c'],
  ['🏴‍☠️|Pirate|Arrr!|b', '🤠|Cowboy|Howdy!|s'],
  ['🌙|Moon|Goodnight!|c', '⭐|Stars|Make a wish|n'],
  ['🥕|Carrot|Night vision!|n', '🌽|Corn|A-maize-ing|s'],
  ['🎈|Hot air balloon|Up, up, up|c', '🚁|Helicopter|Chop chop!|b'],
  ['👀|Talk to animals|What did the dog say?|s', '🌍|Speak every language|Hola! Ciao!|n'],
  ['🧁|Bake it|Smells great!|c', '🛒|Buy it|Smart move|n'],
  ['🐸|Frog|Ribbit!|s', '🦋|Butterfly|So pretty|c'],
  ['🎭|On the stage|Take a bow!|b', '🎧|Behind the scenes|The real boss|n'],
  ['🍉|Watermelon|Seed contest!|s', '🍍|Pineapple|On pizza too?|b'],
  ['🧸|Teddy bear|Big hug!|c', '🪁|Kite|Catch the wind!|b'],
  ['💎|Find treasure|Finders keepers!|b', '🗝️|Find a secret door|Ooh, where to?|s'],
  ['🥪|Sandwich|Cut in triangles?|n', '🍝|Spaghetti|Slurp!|s'],
  ['🛋️|Night in|Pyjamas on|c', '🌆|Night out|Shoes on!|b'],
  ['🐢|Live 200 years|What is the hurry?|n', '🐇|Super speed|Blink and miss it|b'],
  ['🙃|Walk backwards|Beep, beep, beep|s', '🤫|Only whisper|Shhh...|c'],
];

const side = (text) => {
  const [pic, name, says, kind] = text.split('|');
  return Object.freeze({ pic, name, says, kind });
};
export const QUESTIONS = Object.freeze(LINES.map((pair) => Object.freeze(pair.map(side))));
