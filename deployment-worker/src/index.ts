import express from "express";
import dotenv from "dotenv"

const app = express();
dotenv.config();

const PORT : number = Number(process.env.PORT);

app.listen(PORT, ()=>{
    console.log(`Deployment worker is listening on PORT:${PORT}`);
})