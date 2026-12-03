import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root=resolve(import.meta.dirname,'../..');
export default defineConfig({root, configFile:false, plugins:[{ name:'visitor-fixtures', enforce:'pre', resolveId(id, importer) {
 if ((importer?.endsWith('/src/AttractionImage.tsx') || importer?.endsWith('/src/WalkPlanner.tsx')) && id==='./attraction-store') return resolve(import.meta.dirname,'catalogue.ts');
 if (importer?.endsWith('/src/WalkPlanner.tsx') && id==='./walk-planner') return resolve(root,'tests/walk-browser/planner-transport.ts');
 if ((importer?.endsWith('/src/WalkPlanner.tsx') || importer?.endsWith('/src/use-starting-areas.ts')) && id==='./starting-area-store') return resolve(root,'tests/walk-browser/planner-starting-areas.ts');
}},react()], resolve:{alias:{'@':resolve(root,'src')}}, define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://photos.example.test'),'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('visitor-test-key')}, server:{host:'127.0.0.1',port:4198,strictPort:true}});
