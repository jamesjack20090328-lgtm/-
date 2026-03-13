const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'src', 'App.jsx');
let content = fs.readFileSync(filePath, 'utf8');

// The replacements mapping
const replacements = [
    // Hex Backgrounds -> CSS Variables
    { regex: /background:\s*'#0a0d14'/gi, replacement: "background: 'var(--bg-dark)'" },
    { regex: /background:\s*'#12151f'/gi, replacement: "background: 'var(--bg-dark)'" },
    { regex: /background:\s*'#191c28'/gi, replacement: "background: 'var(--bg-card)'" },
    { regex: /background:\s*'#212635'/gi, replacement: "background: 'rgba(0,0,0,0.05)'" }, // map placeholder img bg
    { regex: /backgroundColor:\s*'rgba\(0,0,0,0\.5\)'/gi, replacement: "backgroundColor: 'var(--bg-card)'" }, // AddSpotModal map select

    // Hex Texts -> CSS Variables
    { regex: /color:\s*'#fff'/gi, replacement: "color: 'var(--text-primary)'" },
    { regex: /color:\s*'#ffffff'/gi, replacement: "color: 'var(--text-primary)'" },
    { regex: /color:\s*'white'/gi, replacement: "color: 'var(--text-primary)'" },

    // Whites transparent shadows -> Blacks transparent shadows (for Light mode)
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.05\)/gi, replacement: "rgba(0,0,0,0.05)" },
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.03\)/gi, replacement: "rgba(0,0,0,0.03)" },
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.08\)/gi, replacement: "rgba(0,0,0,0.08)" },
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.1\)/gi, replacement: "rgba(0,0,0,0.1)" },
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.15\)/gi, replacement: "rgba(0,0,0,0.15)" },
    { regex: /rgba\(255,\s*255,\s*255,\s*0\.3\)/gi, replacement: "rgba(0,0,0,0.2)" },
];

let newContent = content;
replacements.forEach(rule => {
    newContent = newContent.replace(rule.regex, rule.replacement);
});

fs.writeFileSync(filePath, newContent, 'utf8');
console.log('App.jsx colors have been updated successfully!');
