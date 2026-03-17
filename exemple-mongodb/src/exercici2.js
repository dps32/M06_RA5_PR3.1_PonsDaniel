const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const PDFDocument = require('pdfkit');


const mongoUrl = 'mongodb://127.0.0.1:27017';
const databaseName = 'stackexchange';
const collectionName = 'questions_top_viewcount';


const outDir = path.join(__dirname, '../../data/out');



// preguntas que ViewCount es mayor que la media de la coleccion
async function getAboveAverageViewCount(collection) {
    const aggResult = await collection.aggregate([
        {
            $group: {
                _id: null,
                avgViewCount: { $avg: { $toDouble: '$question.ViewCount' } }
            }
        }
    ]).toArray();

    if (aggResult.length === 0) {
        console.log('La coleccion esta vacia.');
        return [];
    }

    const avg = aggResult[0].avgViewCount;

    const results = await collection.find(
        {
            $expr: { $gt: [{ $toDouble: '$question.ViewCount' }, avg] }
        },
        {
            projection: { 'question.Title': 1 }
        }
    ).toArray();

    return results;
}

// preguntas que contienen alguna de las palabras en el titulo
async function getTitleKeywordQuestions(collection) {
    const keywords = ['pug', 'wig', 'yak', 'nap', 'jig', 'mug', 'zap', 'gag', 'oaf', 'elf'];

    // regex con todas las palabras como alternativa
    const regexPattern = keywords.join('|');
    const regex = new RegExp(regexPattern, 'i');

    const results = await collection.find(
        {
            'question.Title': { $regex: regex }
        },
        {
            projection: { 'question.Title': 1 }
        }
    ).toArray();

    return results;
}

// generar pdf con los resultados
function generatePDF(docs, outputPath, title) {
    return new Promise((resolve, reject) => {
        // pasteado de https://pdfkit.org/examples/browserify/browser.html
        const doc = new PDFDocument();
        const stream = fs.createWriteStream(outputPath);
        doc.pipe(stream);

        // titulo principal
        doc.fontSize(20).text(title, 100, 80);
        doc.fontSize(12).text('Nombre de resultats: ' + docs.length, 100, 110);
        doc.moveDown(2);

        let y = doc.y;

        // listamos los titulos
        for (let i = 0; i < docs.length; i += 1) {
            let titleText = '(Sin titulo)';

            if (docs[i] && docs[i].question && docs[i].question.Title) {
                titleText = docs[i].question.Title;
            }

            doc.fontSize(10).text((i + 1) + '. ' + titleText, 100, y);
            y = doc.y;

            // si llegamos al final de la pagina, nueva pagina
            if (y > doc.page.height - 80) {
                doc.addPage();
                y = 80;
            }
        }

        doc.end();
        stream.on('finish', resolve);
        stream.on('error', reject);
    });
}

async function loadDataToMongoDB() {
    const client = new MongoClient(mongoUrl);

    try {
        await client.connect();

        const database = client.db(databaseName);
        const collection = database.collection(collectionName);

        // preguntas con ViewCount mayor a la media
        const query1Results = await getAboveAverageViewCount(collection);
        console.log('Consulta 1 - Preguntas con ViewCount > media: ' + query1Results.length);

        // preguntas con palabras en el titulo
        const query2Results = await getTitleKeywordQuestions(collection);
        console.log('Consulta 2 - Preguntas con palabras clave en titulo: ' + query2Results.length);

        if (!fs.existsSync(outDir)) {
            fs.mkdirSync(outDir, { recursive: true });
        }

        // crear los pdfs
        await generatePDF(
            query1Results,
            path.join(outDir, 'informe1.pdf'),
            'Preguntes amb ViewCount superior a la mitjana'
        );

        await generatePDF(
            query2Results,
            path.join(outDir, 'informe2.pdf'),
            'Preguntes amb paraules clau al titol'
        );
    } catch (error) {
        console.error('Error executant exercici2:', error);
        process.exitCode = 1;
    } finally {
        await client.close();
    }
}

loadDataToMongoDB();
